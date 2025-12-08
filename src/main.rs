#[macro_use]
extern crate rocket;

use image::GenericImageView;
use image::imageops::FilterType;
use rocket::State;
use rocket::figment::providers::Format;
use rocket::fs::{FileServer, Options, TempFile, relative};
use rocket::futures::SinkExt;
use rocket::http::{Header, Status};
use rocket::tokio::fs;
use rocket::tokio::sync::{Mutex, broadcast};
use rocket_ws::{Channel, WebSocket};
use std::io::Cursor;

use rocket::fs::NamedFile;
use rocket::serde::{Deserialize, Serialize, json::Json};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

use uuid::Uuid;

const FOG_RESOLUTION_REDUCTION: u32 = 10;
type ClientBroadcast = broadcast::Sender<String>;

mod fog;
mod tokens;
use fog::{Area, Fog, Modification};
use tokens::Token;

struct MapState {
    tokens: Mutex<Vec<Token>>, // Stores token information
    token_size: AtomicU32,
    fog: Mutex<Fog>,
    fog_enabled: AtomicBool,
}

#[derive(Responder)]
#[response(status = 200, content_type = "image/webp")]
struct ImageResponse {
    pixels: Vec<u8>,
    more: Header<'static>,
}

#[derive(Serialize, Deserialize, Debug)]
enum ClientUpdate {
    Fog(bool),          // true = enabled, false = disabled
    Background(String), // Path to background image
    Token(Token),       // Updated token positions
    TokenSize(u32),     // Updated token size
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
    NamedFile::open(Path::new("static").join(&*map))
        .await
        .map_err(|_| Status::NotFound)
}

#[get("/tokens")]
async fn get_tokens(state: &State<MapState>) -> Json<Vec<Token>> {
    let tokens = state.tokens.lock().await;
    println!("Getting tokens: {:?}", *tokens);
    Json(tokens.clone())
}

#[rocket::post("/update_token", format = "json", data = "<updated_token>")]
async fn update_token_positions(
    updated_token: Json<Token>,
    state: &State<MapState>,
    client_broadcast: &State<ClientBroadcast>,
) -> Json<Vec<Token>> {
    let mut tokens = state.tokens.lock().await;
    println!("Tokens before update: {:?}", updated_token);
    let token = tokens
        .iter_mut()
        .find(|token| token.matching_id(&updated_token));
    if let Some(token) = token {
        token.update_position(&updated_token);
    }
    println!("Tokens after update: {:?}", *tokens);
    let message = serde_json::to_string(&ClientUpdate::Token(updated_token.into_inner()))
        .expect("Failed to serialize token update message");
    let _ = client_broadcast.send(message);

    Json(tokens.clone()) // Return the updated state
}

#[rocket::post("/upload_token", data = "<file>")]
async fn upload_token(mut file: TempFile<'_>) -> Result<Json<Token>, Status> {
    let id = Uuid::new_v4();
    let token_image_path = Path::new("images/token/uploads").join(format!("{}.png", id));
    let token_server_path = Path::new("static").join(token_image_path.clone());

    file.copy_to(token_server_path)
        .await
        .map_err(|_| Status::InternalServerError)?;

    let new_token = Token {
        path: token_image_path
            .to_str()
            .ok_or(Status::InternalServerError)?
            .to_string(),
        id: id,
        x: 0.0,
        y: 0.0,
    };

    Ok(Json(new_token))
}

#[rocket::post("/token_register", format = "json", data = "<token>")]
async fn token_register(
    token: Json<Token>,
    state: &State<MapState>,
    client_broadcast: &State<ClientBroadcast>,
) -> Status {
    let mut tokens = state.tokens.lock().await;
    if tokens.iter().any(|t| token.matching_id(t)) {
        return Status::Conflict;
    }
    let token = token.into_inner();
    tokens.push(token.clone());

    let message = serde_json::to_string(&ClientUpdate::Token(token))
        .expect("Failed to serialize token update message");
    let _ = client_broadcast.send(message);
    Status::Ok
}

#[rocket::get("/token_size")]
fn get_token_size(state: &State<MapState>) -> Json<u32> {
    let token_size = state.token_size.load(Ordering::Relaxed);
    Json(token_size)
}

#[rocket::post("/token_size", format = "json", data = "<size>")]
async fn set_token_size(
    size: Json<u32>,
    state: &State<MapState>,
    client_broadcast: &State<ClientBroadcast>,
) -> Status {
    state.token_size.store(*size, Ordering::Relaxed);
    let message = serde_json::to_string(&ClientUpdate::TokenSize(*size))
        .expect("Failed to serialize token size update message");
    let _ = client_broadcast.send(message);
    Status::Ok
}

#[rocket::post("/enable_fog", format = "json", data = "<enabled>")]
async fn enable_fog(
    enabled: Json<bool>,
    state: &State<MapState>,
    client_broadcast: &State<ClientBroadcast>,
) -> Status {
    if let Ok(_) = state.fog_enabled.compare_exchange(
        !*enabled,
        *enabled,
        Ordering::Acquire,
        Ordering::Acquire,
    ) {
        let message = serde_json::to_string(&ClientUpdate::Fog(*enabled))
            .expect("Failed to serialize fog update message");
        let _ = client_broadcast.send(message);
    }
    Status::Ok
}

#[get("/fog_of_war_enabled")]
fn fog_of_war_enabled(state: &State<MapState>) -> Json<bool> {
    let fog_enabled = state.fog_enabled.load(Ordering::Relaxed);
    Json(fog_enabled)
}

#[rocket::get("/fog_of_war")]
async fn fog_of_war(state: &State<MapState>) -> ImageResponse {
    let fog = state.fog.lock().await;

    let mut buf: Vec<u8> = Vec::new();
    (*fog)
        .write_to(&mut Cursor::new(&mut buf), image::ImageFormat::WebP)
        .expect("Failed to write image to temporary buffer");

    ImageResponse {
        pixels: buf,
        more: Header::new("Cache-Control", "no-cache"),
    }
}

#[rocket::post("/defog", format = "json", data = "<area>")]
async fn defog_area(
    area: Json<Area>,
    state: &State<MapState>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let mut fog = state.fog.lock().await;

    let modification = fog.clear(&area).map_err(|_| Status::BadRequest)?;
    if modification == Modification::Changed {
        let message = serde_json::to_string(&ClientUpdate::Fog(true))
            .expect("Failed to serialize fog update message");
        let _ = client_broadcast.send(message);
    }
    Ok(())
}

#[rocket::get("/refog")]
async fn refog_area(
    state: &State<MapState>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let mut fog = state.fog.lock().await;
    (*fog).refog().map_err(|_| Status::InternalServerError)?;
    drop(fog);
    state.fog_enabled.store(true, Ordering::Relaxed);
    let message = serde_json::to_string(&ClientUpdate::Fog(true))
        .expect("Failed to serialize fog update message");
    let _ = client_broadcast.send(message);

    Ok(())
}

fn create_image() -> Fog {
    let mut width = 200;
    let mut height = 200;

    // Load the image
    match image::open("static/images/maps/image.png") {
        Ok(image) => {
            (width, height) = image.dimensions();
            width /= FOG_RESOLUTION_REDUCTION;
            height /= FOG_RESOLUTION_REDUCTION;
        }
        Err(e) => {
            eprintln!(
                "Failed to load image: {}\n will fallback to default size",
                e
            );
        }
    };
    Fog::new("static/images/fog/base_fog.webp", width, height)
}

#[get("/ws")]
fn get_web_socket<'a>(
    socket: WebSocket,
    client_broadcast: &'a State<ClientBroadcast>,
) -> Channel<'a> {
    let mut server_receiver = client_broadcast.subscribe();
    socket.channel(
        move |mut stream_to_client: rocket_ws::stream::DuplexStream| {
            Box::pin(async move {
                loop {
                    match server_receiver.recv().await {
                        Ok(message) => {
                            let _ = stream_to_client
                                .send(rocket_ws::Message::text(message))
                                .await;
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
            })
        },
    )
}

#[get("/map_selection")]
async fn map_selection() -> Result<Json<Vec<String>>, Status> {
    let path = "static/images/maps";
    let mut map_thumbnails = Vec::new();
    match fs::read_dir(path).await {
        Ok(mut entries) => {
            while let Some(entry) = entries
                .next_entry()
                .await
                .map_err(|_| Status::InternalServerError)?
            {
                let file_name = entry.file_name();
                map_thumbnails.push(file_name.to_string_lossy().to_string());
            }
        }
        Err(e) => eprintln!("Error listing maps: {}", e),
    }
    Ok(Json(map_thumbnails))
}

#[get("/map_token/<path..>")]
async fn map_token(path: PathBuf) -> Result<ImageResponse, Status> {
    let img_path = Path::new("static/images/maps").join(&path);
    let img = image::open(img_path).map_err(|_| Status::NotFound)?;
    let thumbnail_width = 300;
    let thumbnail_height = 300;

    // Resize the image
    let thumbnail = img.resize(thumbnail_width, thumbnail_height, FilterType::Nearest);
    let mut buf: Vec<u8> = Vec::new();
    thumbnail
        .write_to(&mut Cursor::new(&mut buf), image::ImageFormat::WebP)
        .expect("Failed to write image to temporary buffer");

    Ok(ImageResponse {
        pixels: buf,
        more: Header::new("Cache-Control", "no-cache"),
    })
}

#[rocket::post("/select_map/<map_name>")]
async fn select_map(
    map_name: &str,
    map: &State<Mutex<String>>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let mut map_lock = map.lock().await;
    *map_lock = format!("images/maps/{}", map_name);
    drop(map_lock);
    let _ = client_broadcast.send(
        serde_json::to_string(&ClientUpdate::Background(format!(
            "/images/maps/{}",
            map_name
        )))
        .map_err(|_| Status::InternalServerError)?,
    );
    Ok(())
}

#[rocket::launch]
fn rocket() -> _ {
    let initial_tokens = vec![
        Token {
            path: String::from("images/token/arcadia_token.png"),
            id: Uuid::new_v4(),
            x: 0.0,
            y: 0.0,
        },
        Token {
            path: String::from("images/token/elvion_token.png"),
            id: Uuid::new_v4(),
            x: 0.0,
            y: 0.1,
        },
        Token {
            path: String::from("images/token/scipio_token.png"),
            id: Uuid::new_v4(),
            x: 0.1,
            y: 0.0,
        },
        Token {
            path: String::from("images/token/xylia_token.png"),
            id: Uuid::new_v4(),
            x: 0.1,
            y: 0.1,
        },
    ];
    let (client_broadcast, _) = broadcast::channel::<String>(32);
    let map = Mutex::new(String::from("images/maps/image.png"));
    rocket::build()
        .manage(MapState {
            tokens: Mutex::new(initial_tokens),
            token_size: AtomicU32::new(50),
            fog: Mutex::new(create_image()),
            fog_enabled: AtomicBool::new(true),
        }) // Manage shared stat
        .manage(client_broadcast)
        .manage(map)
        .mount("/", routes![index, static_files, active_map])
        .mount(
            "/api",
            routes![
                get_tokens,
                update_token_positions,
                upload_token,
                token_register,
                get_token_size,
                set_token_size,
                fog_of_war,
                defog_area,
                refog_area,
                enable_fog,
                fog_of_war_enabled,
                get_web_socket,
                select_map
            ],
        )
        .mount("/select_map", routes![map_selection, map_token])
        .mount("/", FileServer::new(relative!("static"), Options::None)) // Serve static files
        .configure(rocket::Config::figment().merge(("port", 8001)))
        .configure(
            rocket::Config::figment().merge(rocket::figment::providers::Toml::file("Rocket.toml")),
        )
}
