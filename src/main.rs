#[macro_use] extern crate rocket;

use image::{GenericImageView, ImageBuffer, Rgba, RgbaImage};
use rocket::figment::providers::Format;
use rocket::State;
use rocket::fs::{FileServer, Options, TempFile, relative};
use rocket::http::{Header, Status};
use rocket::tokio::sync::{Mutex, broadcast};
use rocket_ws::{Channel, WebSocket};
use rocket::futures::{SinkExt};
use std::collections::HashMap;
use std::io::Cursor;

use std::path::{PathBuf, Path};
use rocket::fs::NamedFile;
use rocket::serde::{Serialize, Deserialize, json::Json};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

use uuid::Uuid;

const FOG_RESOLUTION_REDUCTION: u32 = 10; 
type ClientBroadcast = broadcast::Sender<String>;

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Token {
    path: String,
    id : Uuid,
    x: f32, // X position
    y: f32, // Y position
}

struct TokenState {
    tokens: Mutex<Vec<Token>>, // Stores token information
    token_size: AtomicU32,
    fog: Mutex<RgbaImage>,
    fog_enabled: AtomicBool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct ClientState {
    token_changed: bool,
    background_changed: bool,
    fog_changed: bool,
}

type ClientStates = Mutex<HashMap<Uuid, ClientState>>;

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Point {
    x: u32,
    y: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Area {
    start: Point,
    end: Point,
}

#[derive(Responder)]
#[response(status = 200, content_type = "image/webp")]
struct FogOfWar{
    pixels: Vec<u8>,
    more : Header<'static>,
}

#[derive(Serialize, Deserialize, Debug)]
enum ClientUpdate {
    Fog(bool), // true = enabled, false = disabled
    Background(String), // Path to background image
    Token(Token), // Updated token positions
    TokenSize(u32), // Updated token size
}

#[get("/")]
async fn index() -> Option<NamedFile> {
    NamedFile::open(Path::new("static/index.html")).await.ok()
}

#[rocket::get("/<path..>")]
async fn static_files(path: PathBuf) -> Option<NamedFile> {
    println!("Serving static file: {:?}", path);
    NamedFile::open(Path::new("static").join(path)).await.ok()
}

fn active_map_path() -> String {
    "static/images/image.png".to_string()
}

#[rocket::get("/images/active_map")]
async fn active_map() -> Option<NamedFile> {
    NamedFile::open(Path::new(&active_map_path())).await.ok()
}
#[get("/tokens")]
async fn get_tokens(state: &State<TokenState>) -> Json<Vec<Token>> {
    let tokens = state.tokens.lock().await;
    println!("Getting tokens: {:?}", *tokens);
    Json(tokens.clone())
}

#[rocket::post("/update_token", format = "json", data = "<updated_token>")]
async fn update_token_positions(updated_token: Json<Token>, state: &State<TokenState>, client_broadcast: &State<ClientBroadcast>) -> Json<Vec<Token>> {
    let mut tokens = state.tokens.lock().await;
    println!("Tokens before update: {:?}", updated_token);
    let token = tokens.iter_mut().find(|token| updated_token.id == token.id);
    if let Some(token) = token {
        token.x = updated_token.x;
        token.y = updated_token.y;
    }
    println!("Tokens after update: {:?}", *tokens);
    let message = serde_json::to_string(&ClientUpdate::Token(updated_token.into_inner())).expect("Failed to serialize token update message");
    let _ = client_broadcast.send(message);

    Json(tokens.clone()) // Return the updated state
}


#[rocket::post("/upload_token", data = "<file>")]
async fn upload_token(mut file: TempFile<'_>) -> Result<Json<Token>, Status> {
    let id = Uuid::new_v4();
    let token_image_path = Path::new("token_images").join(format!("{}.png", id));
    let token_server_path = Path::new("static").join(token_image_path.clone());

    file.copy_to(token_server_path).await.map_err(|_| Status::InternalServerError)?;

    let new_token = Token {
        path: token_image_path.to_str().ok_or(Status::InternalServerError)?.to_string(),
        id: id,
        x: 0.0, 
        y: 0.0,
    };

    Ok(Json(new_token)) 
}

#[rocket::post("/token_register", format = "json", data = "<token>")]
async fn token_register(token: Json<Token>, state: &State<TokenState>, client_broadcast: &State<ClientBroadcast>) -> Status {
    let mut tokens = state.tokens.lock().await;
    if tokens.iter().any(|t| t.id == token.id) {
        return Status::Conflict; 
    }
    let token = token.into_inner();
    tokens.push(token.clone());

    let message = serde_json::to_string(&ClientUpdate::Token(token)).expect("Failed to serialize token update message");
    let _ = client_broadcast.send(message);
    Status::Ok
}

#[rocket::get("/token_size")]
fn get_token_size(state: &State<TokenState>) -> Json<u32> {
    let token_size = state.token_size.load(Ordering::Relaxed);
    Json(token_size)
}

#[rocket::post("/token_size", format = "json", data = "<size>")]
async fn set_token_size(size: Json<u32>, state: &State<TokenState>, client_broadcast: &State<ClientBroadcast>) -> Status {
    state.token_size.store(*size, Ordering::Relaxed);
    let message = serde_json::to_string(&ClientUpdate::TokenSize(*size)).expect("Failed to serialize token size update message");
    let _ = client_broadcast.send(message);
    Status::Ok
}

#[rocket::post("/enable_fog", format = "json", data = "<enabled>")]
async fn enable_fog(enabled: Json<bool>, state: &State<TokenState>, client_broadcast: &State<ClientBroadcast>) -> Status {
    if let Ok(_) = state.fog_enabled.compare_exchange(!*enabled, *enabled, Ordering::Acquire, Ordering::Acquire) {
        let message = serde_json::to_string(&ClientUpdate::Fog(*enabled)).expect("Failed to serialize fog update message");
        let _ = client_broadcast.send(message);
    }
    Status::Ok
}

#[get("/fog_of_war_enabled")]
fn fog_of_war_enabled(state: &State<TokenState>) -> Json<bool> {
    let fog_enabled = state.fog_enabled.load(Ordering::Relaxed);
    Json(fog_enabled)
}

#[rocket::get("/fog_of_war")]
async fn fog_of_war(state: &State<TokenState>) -> FogOfWar{
    let fog = state.fog.lock().await;

    let mut buf: Vec<u8> = Vec::new();
    (*fog).write_to(&mut Cursor::new(&mut buf), image::ImageFormat::WebP).expect("Failed to write image to temporary buffer");

    FogOfWar { pixels: buf, more: Header::new("Cache-Control", "no-cache")}
}

#[rocket::post("/defog", format = "json", data = "<area>")]
async fn defog_area(area: Json<Area>, state: &State<TokenState>, client_broadcast: &State<ClientBroadcast>) -> Status {
    let mut fog = state.fog.lock().await;
    let scaled_area = Area{
        start: Point { x: area.start.x / FOG_RESOLUTION_REDUCTION, y: area.start.y / FOG_RESOLUTION_REDUCTION },
        end: Point { x: area.end.x / FOG_RESOLUTION_REDUCTION, y: area.end.y / FOG_RESOLUTION_REDUCTION }
    };
    let x_min = scaled_area.start.x.min(scaled_area.end.x);
    let x_max = scaled_area.start.x.max(scaled_area.end.x).min(fog.width()); // Ensure within the fog width
    let y_min = scaled_area.start.y.min(scaled_area.end.y);
    let y_max = scaled_area.start.y.max(scaled_area.end.y).min(fog.height()); // Ensure within the fog height
    let mut change = false;

    // Loop through the specified area and set all pixels to fully transparent
    for y in y_min..y_max {
        for x in x_min..x_max {
            if fog.get_pixel(x, y)[3] != 0 {
                change = true;
            }
            fog.put_pixel(x, y, Rgba([0, 0, 0, 0])); // Set to fully transparent
        }
    }
    if change {
        let message = serde_json::to_string(&ClientUpdate::Fog(true)).expect("Failed to serialize fog update message");
        let _ = client_broadcast.send(message);
    }
    Status::Ok
}


#[rocket::get("/refog")]
async fn refog_area(state: &State<TokenState>, client_broadcast: &State<ClientBroadcast>) -> Status {
    let mut fog = state.fog.lock().await;
    (*fog).pixels_mut().for_each(|pixel| {
        *pixel = Rgba([0, 0, 0, 255]);
    });
    drop(fog);
    state.fog_enabled.store(true, Ordering::Relaxed);
    let message = serde_json::to_string(&ClientUpdate::Fog(true)).expect("Failed to serialize fog update message");
    let _ = client_broadcast.send(message);
    
    Status::Ok
}

fn create_image() -> RgbaImage {

    let mut width = 200;
    let mut height = 200;

    // Load the image
    match image::open(active_map_path()) {
        Ok(image) => {
            (width, height) = image.dimensions();
            width /= FOG_RESOLUTION_REDUCTION;
            height /= FOG_RESOLUTION_REDUCTION;
        }
        Err(e) => {
            eprintln!("Failed to load image: {}\n will fallback to default size", e);
        }
    };
    let mut img: RgbaImage = ImageBuffer::new(width, height);

    img.pixels_mut().for_each(|pixel| {
        *pixel = Rgba([0, 0, 0, 255]); // Black pixel
    });

    img
}

#[rocket::get("/client_id")]
async fn get_client_id(state: &State<ClientStates>) -> Json<Uuid> {
    let mut client_states = state.lock().await;
    let client_id = Uuid::new_v4();
    client_states.insert(client_id, ClientState {
        token_changed: true,
        background_changed: true,
        fog_changed: true,
    });
    Json(client_id)
}

#[get("/ws")]
fn get_web_socket<'a>(socket: WebSocket,  client_broadcast: &'a State<ClientBroadcast>) -> Channel<'a> {
    let mut server_receiver = client_broadcast.subscribe();
    socket.channel(move |mut stream_to_client: rocket_ws::stream::DuplexStream| Box::pin(async move {
        loop {
            match server_receiver.recv().await {
                Ok(message) => {
                    let _ = stream_to_client.send(rocket_ws::Message::text(message)).await;
                }
                Err(error) => {
                    if error == broadcast::error::RecvError::Closed {
                        println!("WebSocket connection closed");
                        break;
                    } else {
                        eprintln!("WebSocket receive error: {}", error);
                    }
                    break;
                }
            }
        }

        Ok(())
    }))
}

#[rocket::launch]
fn rocket() -> _ {
    let initial_tokens = vec![
        Token { path: String::from("/token/arcadia_token.png"), id: Uuid::new_v4(), x: 100.0, y: 100.0 },
        Token { path: String::from("/token/elvion_token.png"), id: Uuid::new_v4(), x: 200.0, y: 200.0 },
    ];
    let client_states: ClientStates = Mutex::new(HashMap::new());
    let (client_broadcast, _) = broadcast::channel::<String>(32);
    rocket::build()
        .manage(TokenState { tokens: Mutex::new(initial_tokens), token_size: AtomicU32::new(50), fog: Mutex::new(create_image()), fog_enabled: AtomicBool::new(true) }) // Manage shared state
        .manage(client_states)
        .manage(client_broadcast)
        .mount("/", routes![index, static_files, active_map])
        .mount("/api", routes![get_tokens, update_token_positions, upload_token, token_register, get_token_size, set_token_size, fog_of_war, defog_area, get_client_id, refog_area, enable_fog, fog_of_war_enabled, get_web_socket]) 
        .mount("/", FileServer::new(relative!("static"), Options::None)) // Serve static files
        .configure(rocket::Config::figment().merge(("port", 8001)))
        .configure(rocket::Config::figment().merge(rocket::figment::providers::Toml::file("Rocket.toml")))
}
