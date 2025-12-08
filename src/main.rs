#[macro_use] extern crate rocket;

use image::imageops::FilterType;
use image::{GenericImageView, ImageBuffer, Rgba, RgbaImage};
use rocket::figment::providers::Format;
use rocket::State;
use rocket::fs::{FileServer, Options, TempFile, relative};
use rocket::http::{Header, Status};
use rocket::tokio::fs;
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

const FOG_RESOLUTION_REDUCTION: u32 = 1; 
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
    x: f32,
    y: f32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Area {
    start: Point,
    end: Point,
}

#[derive(Responder)]
#[response(status = 200, content_type = "image/webp")]
struct GeneratedImage{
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

#[rocket::get("/images/active_map")]
async fn active_map(map: &State<Mutex<String>>) -> Result<NamedFile, Status> {
    let map = map.lock().await;
    println!("Serving active map: {}", &*map);
    NamedFile::open(Path::new("static").join(&*map)).await.map_err(|_| Status::NotFound)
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
async fn fog_of_war(state: &State<TokenState>) -> GeneratedImage{
    let fog = state.fog.lock().await;

    let mut buf: Vec<u8> = Vec::new();
    (*fog).write_to(&mut Cursor::new(&mut buf), image::ImageFormat::WebP).expect("Failed to write image to temporary buffer");

    GeneratedImage { pixels: buf, more: Header::new("Cache-Control", "no-cache")}
}

#[rocket::post("/defog", format = "json", data = "<area>")]
async fn defog_area(area: Json<Area>, state: &State<TokenState>, client_broadcast: &State<ClientBroadcast>) -> Status {
    let mut fog = state.fog.lock().await;
    
    let scaled_start_x = (area.start.x * fog.width() as f32) as u32;
    let scaled_start_y = (area.start.y * fog.height() as f32) as u32;
    let scaled_end_x = (area.end.x * fog.width() as f32) as u32;
    let scaled_end_y = (area.end.y * fog.height() as f32) as u32;

    if scaled_start_x >= fog.width() || scaled_start_y > fog.height() ||
       scaled_end_x >= fog.width() || scaled_end_y > fog.height() {
            return Status::BadRequest;
        }
    let mut change = false;
    let start_x = scaled_start_x.min(scaled_end_x);
    let start_y = scaled_start_y.min(scaled_end_y);
    let end_x = scaled_start_x.max(scaled_end_x);
    let end_y = scaled_start_y.max(scaled_end_y);

    // Loop through the specified area and set all pixels to fully transparent
    for y in start_y..end_y {
        for x in start_x..end_x {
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
        *pixel = Rgba([0, 0, 0, 125]);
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
    match image::open("static/images/image.png") {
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


#[get("/map_selection")]
async fn map_selection() -> Result<Json<Vec<String>>, Status> {
    let path = "static/images";
    let mut map_thumbnails = Vec::new();
    match fs::read_dir(path).await {
        Ok(mut entries) => {
            while let Some(entry) = entries.next_entry().await.map_err(|_| Status::InternalServerError)? {
                let file_name = entry.file_name();
                map_thumbnails.push(file_name.to_string_lossy().to_string());
            }
        }
        Err(e) => eprintln!("Error listing maps: {}", e),
    }
    Ok(Json(map_thumbnails))
}

#[get("/map_token/<path..>")]
async fn map_token(path: PathBuf) -> Result<GeneratedImage, Status> {
    let img_path = Path::new("static").join(&path);
    let img = image::open(img_path).map_err(|_| Status::NotFound)?;
    let thumbnail_width = 300;
    let thumbnail_height = 300;

    // Resize the image
    let thumbnail = img.resize(thumbnail_width, thumbnail_height, FilterType::Nearest);
    let mut buf: Vec<u8> = Vec::new();
    thumbnail.write_to(&mut Cursor::new(&mut buf), image::ImageFormat::WebP).expect("Failed to write image to temporary buffer");

    Ok(GeneratedImage { pixels: buf, more: Header::new("Cache-Control", "no-cache")})
}

#[rocket::post("/select_map/<map_name>")]
async fn select_map(map_name: &str, map: &State<Mutex<String>>,  client_broadcast: &State<ClientBroadcast>) -> Result<(), Status> {
    let mut map_lock = map.lock().await;
    *map_lock = format!("images/{}", map_name);
    drop(map_lock);
    let _ = client_broadcast.send(
        serde_json::to_string(&ClientUpdate::Background(format!("/images/{}", map_name)))
        .map_err(|_| Status::InternalServerError)?);
    Ok(())
}

#[rocket::launch]
fn rocket() -> _ {
    let initial_tokens = vec![
        Token { path: String::from("/token/arcadia_token.png"), id: Uuid::new_v4(), x: 0.0, y: 0.0 },
        Token { path: String::from("/token/elvion_token.png"), id: Uuid::new_v4(), x: 0.0, y: 0.1 },
        Token { path: String::from("/token/scipio_token.png"), id: Uuid::new_v4(), x: 0.1, y: 0.0 },
        Token { path: String::from("/token/xylia_token.png"), id: Uuid::new_v4(), x: 0.1, y: 0.1 },
    ];
    let client_states: ClientStates = Mutex::new(HashMap::new());
    let (client_broadcast, _) = broadcast::channel::<String>(32);
    let map = Mutex::new(String::from("images/image.png"));
    rocket::build()
        .manage(TokenState { tokens: Mutex::new(initial_tokens), token_size: AtomicU32::new(50), fog: Mutex::new(create_image()), fog_enabled: AtomicBool::new(true) }) // Manage shared state
        .manage(client_states)
        .manage(client_broadcast)
        .manage(map)
        .mount("/", routes![index, static_files, active_map])
        .mount("/api", routes![get_tokens, update_token_positions, upload_token, token_register, get_token_size, set_token_size, fog_of_war, defog_area, get_client_id, refog_area, enable_fog, fog_of_war_enabled, get_web_socket, select_map]) 
        .mount("/select_map", routes![map_selection, map_token])
        .mount("/", FileServer::new(relative!("static"), Options::None)) // Serve static files
        .configure(rocket::Config::figment().merge(("port", 8001)))
        .configure(rocket::Config::figment().merge(rocket::figment::providers::Toml::file("Rocket.toml")))
}
