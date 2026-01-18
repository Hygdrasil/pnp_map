#[macro_use]
extern crate rocket;

use image::imageops::FilterType;
use rocket::State;
use rocket::figment::providers::Format;
use rocket::fs::{FileServer, Options, TempFile, relative};
use rocket::futures::SinkExt;
use rocket::http::{Header, Status};
use rocket::tokio::fs;
use rocket::tokio::sync::{Mutex, broadcast};
use rocket_ws::{Channel, WebSocket};
use std::collections::HashMap;
use std::io::Cursor;

use rocket::fs::NamedFile;
use rocket::serde::{Deserialize, Serialize, json::Json};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use image_hasher::HasherConfig;

use uuid::Uuid;

const FOG_RESOLUTION_REDUCTION: u32 = 10;
type ClientBroadcast = broadcast::Sender<String>;

mod fog;
mod tokens;
use fog::{Area, Fog, Modification, Point};
use tokens::Token;

#[derive(Serialize, Deserialize)]
struct MapState {
    tokens: Vec<Token>, // Stores token information
    token_size: AtomicU32,
    grid_active: AtomicBool,
    fog: Fog,
    fog_enabled: AtomicBool,
}

type Maps = Mutex<UnsyncedMaps>;

#[derive(Serialize, Deserialize)]
struct UnsyncedMaps(HashMap<String, MapState>);
type ActiveMap = Mutex<String>;

impl UnsyncedMaps {
    fn insert_if_missing(&mut self, map_name: &str) {
        let maps = &mut self.0;
        if !maps.contains_key(map_name) {
            let tokens = vec![
                Token {
                    path: String::from("images/token/arcadia_token.png"),
                    id: Uuid::new_v4(),
                    x: 0.0,
                    y: 0.0,
                    dead: false,
                    hidden: false
                },
                Token {
                    path: String::from("images/token/elvion_token.png"),
                    id: Uuid::new_v4(),
                    x: 0.0,
                    y: 0.1,
                    dead: false,
                    hidden: false
                },
                Token {
                    path: String::from("images/token/scipio_token.png"),
                    id: Uuid::new_v4(),
                    x: 0.1,
                    y: 0.0,
                    dead: false,
                    hidden: false
                },
                Token {
                    path: String::from("images/token/xylia_token.png"),
                    id: Uuid::new_v4(),
                    x: 0.1,
                    y: 0.1,
                    dead: false,
                    hidden: false
                },
            ];
            maps.insert(
                map_name.to_string(),
                MapState {
                    tokens: tokens,
                    token_size: AtomicU32::new(50),
                    grid_active: AtomicBool::new(true),
                    fog: Fog::from_background(
                        map_name,
                        FOG_RESOLUTION_REDUCTION,
                        200,
                    ),
                    fog_enabled: AtomicBool::new(true),
                },
            );
        }
    }

    async fn access<F, R>(&mut self, active_map: &ActiveMap, f: F) -> R
    where
        F: FnOnce(&MapState) -> R,
    {
        let active_map_name = active_map.lock().await;
        self.insert_if_missing(&*active_map_name);
        f(self.0.get(&*active_map_name).
            expect("MapState should have been inserted")
        )
    }

    async fn access_mut<F, R>(&mut self, active_map: &ActiveMap, f: F) -> R
    where
        F: FnOnce(&mut MapState) -> R,
    {
        let active_map_name = active_map.lock().await;
        self.insert_if_missing(&*active_map_name);
        f(self.0.get_mut(&*active_map_name)
            .expect("MapState should have been inserted")
        )
    }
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
    Removed(String),    // Token ID of removed token
    TokenSize(u32),     // Updated token size
    GridState(bool),   // true = grid active, false = grid inactive
}

#[get("/")]
async fn index() -> Option<NamedFile> {
    NamedFile::open(Path::new("static/index.html")).await.ok()
}

#[get("/gm")]
async fn gm() -> Option<NamedFile> {
    NamedFile::open(Path::new("static/index.html")).await.ok()
}

#[rocket::get("/<path..>")]
async fn static_files(path: PathBuf) -> Option<NamedFile> {
    println!("Serving static file: {:?}", path);
    NamedFile::open(Path::new("static").join(path)).await.ok()
}

#[rocket::get("/images/active_map")]
async fn active_map(map: &State<ActiveMap>) -> String {
    let map = map.lock().await;
    map.clone()
}

#[get("/tokens")]
async fn get_tokens(active_map: &State<ActiveMap>, maps: &State<Maps>) -> Result<Json<Vec<Token>>, Status> {
    let tokens = maps.lock().await.access(&active_map, |map_state| {
       map_state.tokens.clone()
    }).await;
    Ok(Json(tokens))
}

#[rocket::post("/token_position/<token_id>", format = "json", data = "<position>")]
async fn update_token_positions(
    token_id: &str,
    position: Json<Point>,
    active_map: &State<ActiveMap>, 
    maps: &State<Maps>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let token = maps.lock().await.access_mut(&active_map, |map_state| {
        let tokens = &mut map_state.tokens;
        let token = tokens.iter_mut()
            .find(|token| token.id.to_string() == token_id)
            .ok_or(Status::NotFound)?;
        token.x = position.x;
        token.y = position.y;
        Ok(token.clone())
    }).await?;

    let message = serde_json::to_string(&ClientUpdate::Token(token))
        .expect("Failed to serialize token update message");
    let _ = client_broadcast.send(message);
    store_maps_state(maps).await?;

    Ok(()) 
}

#[rocket::post("/modify_token/<token_id>", format = "json", data = "<modification>")]
async fn modify_token(
    token_id: &str,
    modification: Json<&str>,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let modification = *modification;
    if modification == "removeToken"{
        maps.lock().await.access_mut(&active_map, |map_state| {
            let tokens = &mut map_state.tokens;
            let index = tokens.iter()
                .position(|token| token.id.to_string() == token_id)
                .ok_or(Status::NotFound)?;
            tokens.remove(index);
            Ok(tokens.clone())
        }).await?;
        let message = serde_json::to_string(&ClientUpdate::Removed(token_id.to_string()))
            .expect("Failed to serialize token removal message");
        let _ = client_broadcast.send(message);
    }else{
        let modification = match modification {
            "markDead" => tokens::Modification::ToggleDead,
            "hideToken" => tokens::Modification::ToggleHidden,
            _ => return Err(Status::BadRequest)?
        };
        let token = maps.lock().await.access_mut(&active_map, |map_state| {
                let tokens = &mut map_state.tokens;
                let token = tokens
                    .iter_mut()
                    .find(|token| token.id.to_string() == token_id)
                    .ok_or(Status::NotFound)?;
                token.apply_modification(&modification);
                Ok(token.clone())
            }).await?;
        let message = serde_json::to_string(&ClientUpdate::Token(token))
            .expect("Failed to serialize token modification message");
        let _ = client_broadcast.send(message);
    }
    store_maps_state(maps).await?;
    Ok(())
}

async fn store_maps_state(maps: &Maps) -> Result<(), Status> {
    let maps_lock = maps.lock().await;
    // store to json file
    let serialized = serde_json::to_string(&maps_lock.0)
        .map_err(|_| Status::InternalServerError)?;
    fs::write("maps_state.json", serialized)
        .await
        .map_err(|_| Status::InternalServerError)?;
    Ok(())
}

async fn load_maps_state() -> UnsyncedMaps {
    fs::read_to_string("maps_state.json")
        .await
        .map_err(|_| Err(()))
        .and_then(|data| serde_json::from_str::<UnsyncedMaps>(&data).map_err(|_|Err(())))
        .unwrap_or_else(|_:Result<UnsyncedMaps, ()>| UnsyncedMaps(HashMap::new()))
}

fn calculate_image_hash(image_path: &Path) -> Result<String, Status> {
    let hasher = HasherConfig::new().to_hasher();
    let img = image::open(image_path).map_err(|_| Status::InternalServerError)?;
    let img_buffer = img.to_rgba8();
    let hash = hasher.hash_image(&img_buffer);
    Ok(hash.to_base64())
}

#[rocket::post("/upload_token", data = "<file>")]
async fn upload_token(mut file: TempFile<'_>) -> Result<Json<Token>, Status> {
    let extension = file.content_type().ok_or_else(|| Status::BadRequest)?.extension()
    .ok_or_else(|| Status::BadRequest)?.to_string();
     let id = Uuid::new_v4();

    let token_image_path = Path::new("images/token/uploads").join(format!("{}.{}", id, extension));
    let token_server_path = Path::new("static").join(token_image_path.clone());
    file.copy_to(token_server_path.clone())
        .await
        .map_err(|_| Status::InternalServerError)?;

    let hash = calculate_image_hash(token_server_path.as_path());
    let hash = match hash {
        Ok(hash) => hash,
        Err(_) => {
            let _ = fs::remove_file(token_server_path.clone()).await;
            return Err(Status::BadRequest);
        }
    };
    let hash_path = Path::new("images/token/uploads").join(format!("{}.{}", hash, extension));
    let hash_server_path = Path::new("static").join(hash_path.clone());
    if !hash_server_path.exists(){
        println!("Storing uploaded token at {:?} {:?}", hash_path, token_server_path);
        let _ = fs::rename(
            token_server_path,
            hash_server_path,
        ).await.map_err(|_| Status::InsufficientStorage)?;
    }
    else {
        let _ = fs::remove_file(token_server_path).await
            .map_err(|_| Status::InternalServerError)?;
    }

    let new_token = Token {
        path: hash_path
            .to_str()
            .ok_or(Status::InternalServerError)?
            .to_string(),
        id: Uuid::new_v4(),
        x: 0.0,
        y: 0.0,
        dead: false,
        hidden: false
    };

    Ok(Json(new_token))
}

#[rocket::post("/token_register", format = "json", data = "<token>")]
async fn token_register(
    token: Json<Token>,
    active_map: &State<ActiveMap>, 
    maps: &State<Maps>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let token = token.into_inner();
    maps.lock().await.access_mut(&active_map, |map_state| {
        let tokens = &mut map_state.tokens;
        if tokens.iter().any(|t| token.matching_id(t)) {
            return Err(Status::Conflict);
        }
        tokens.push(token.clone());
        Ok(())
    }).await?;
    let message = serde_json::to_string(&ClientUpdate::Token(token))
        .expect("Failed to serialize token update message");
    let _ = client_broadcast.send(message);
    store_maps_state(&maps).await?;
    Ok(())
}

#[rocket::get("/token_size")]
async fn get_token_size(active_map: &State<ActiveMap>, maps: &State<Maps>) -> Result<Json<u32>, Status> {
    let token_size = maps.lock().await.access(&active_map, |map_state| {
        map_state.token_size.load(Ordering::Relaxed)
    }).await;
    Ok(Json(token_size))
}

#[rocket::post("/token_size", format = "json", data = "<size>")]
async fn set_token_size(
    size: Json<u32>,
    active_map: &State<ActiveMap>, 
    maps: &State<Maps>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    maps.lock().await.access_mut(active_map, |map_state| {
        map_state.token_size.store(*size, Ordering::Relaxed);
    }).await;

    let message = serde_json::to_string(&ClientUpdate::TokenSize(*size))
        .expect("Failed to serialize token size update message");
    let _ = client_broadcast.send(message);
    Ok(())
}

#[rocket::get("/grid_state")]
async fn get_grid_state(active_map: &State<ActiveMap>, maps: &State<Maps>) -> Result<Json<bool>, Status> {
    let grid_state = maps.lock().await.access(&active_map, |map_state| {
        map_state.grid_active.load(Ordering::Relaxed)
    }).await;
    Ok(Json(grid_state))
}

#[rocket::post("/grid_state", format = "json", data = "<state>")]
async fn set_grid_state(
    state: Json<bool>,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    maps.lock().await.access_mut(active_map, |map_state| {
        map_state.grid_active.store(*state, Ordering::Relaxed);
    }).await;

    let message = serde_json::to_string(&ClientUpdate::GridState(*state))
        .expect("Failed to serialize grid state update message");
    let _ = client_broadcast.send(message);
    Ok(())
}

#[rocket::post("/enable_fog", format = "json", data = "<enabled>")]
async fn enable_fog(
    enabled: Json<bool>,
    active_map: &State<ActiveMap>, 
    maps: &State<Maps>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    maps.lock().await.access_mut(&active_map, |map_state| {
        if let Ok(_) = map_state.fog_enabled.compare_exchange(
            !*enabled,
            *enabled,
            Ordering::Acquire,
            Ordering::Acquire,
        ) {
            let message = serde_json::to_string(&ClientUpdate::Fog(*enabled))
                .expect("Failed to serialize fog update message");
            let _ = client_broadcast.send(message);
        }
    }).await;
    store_maps_state(&maps).await
}

#[get("/fog_of_war_enabled")]
async fn fog_of_war_enabled(active_map: &State<ActiveMap>, maps: &State<Maps>) -> Result<Json<bool>, Status> {
    let fog_enabled = maps.lock().await.access(&active_map, |map_state| {
        map_state.fog_enabled.load(Ordering::Relaxed)
    }).await;
    Ok(Json(fog_enabled))
}

#[rocket::get("/fog_of_war")]
async fn fog_of_war(active_map: &State<ActiveMap>, maps: &State<Maps>) -> Result<ImageResponse, Status> {
    let response = maps.lock().await.access(&active_map, |map_state| {
        let mut buf: Vec<u8> = Vec::new();
        let fog = &map_state.fog;
        fog.write_to(&mut Cursor::new(&mut buf), image::ImageFormat::WebP)
           .expect("Failed to write image to temporary buffer");

        Ok(ImageResponse {
            pixels: buf,
            more: Header::new("Cache-Control", "no-cache"),
        })
    }).await;

   response
}

#[rocket::post("/defog", format = "json", data = "<area>")]
async fn defog_area(
    area: Json<Area>,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let modification = maps.lock().await.access_mut(&active_map, |map_state| {
        map_state.fog_enabled.store(true, Ordering::Relaxed);
        map_state.fog.clear(&area).map_err(|_| Status::BadRequest)
    }).await?;
    if modification == Modification::Changed {
        let message = serde_json::to_string(&ClientUpdate::Fog(true))
            .expect("Failed to serialize fog update message");
        let _ = client_broadcast.send(message);
    }
    Ok(())
}

#[rocket::get("/refog")]
async fn refog_area(
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    maps.lock().await.access_mut(&active_map, |map_state| {
        map_state.fog_enabled.store(true, Ordering::Relaxed);
        map_state.fog.refog().map_err(|_| Status::InternalServerError)
    }).await?;
    
    let message = serde_json::to_string(&ClientUpdate::Fog(true))
        .expect("Failed to serialize fog update message");
    let _ = client_broadcast.send(message);

    Ok(())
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

async fn map_cleanup() -> Result<(), Status> {
    let maps_path = Path::new("static/images/maps");
    let mut entries = fs::read_dir(maps_path).await.expect("Failed to read maps directory");

    while let Some(entry) = entries.next_entry().await.map_err(|_| Status::InternalServerError)? {
        let file_name = entry.file_name();
        create_thumbnail_if_needed(file_name.to_str().unwrap()).await?;
        create_resize_if_needed(file_name.to_str().unwrap()).await?;
    }

    Ok(())
}

async fn create_thumbnail_if_needed(file_name: &str) -> Result<(), Status> {
    let path = Path::new("static/images/maps_token").join(&*file_name);
    // if thumbnail already exists, return Ok(())
    if path.exists() {
        return Ok(());
    }
    println!("Creating thumbnail for map: {}", file_name);
    let img_path = Path::new("static/images/maps").join(file_name);
    let img = image::open(img_path.clone()).map_err(|_| Status::NotFound)?;
    let thumbnail_width = 100;
    let thumbnail_height = 100;
    let resized = img.resize(thumbnail_width, thumbnail_height, FilterType::Nearest);
    resized.save(path)
        .map_err(|_| Status::InternalServerError).map_err(|_| Status::InsufficientStorage)?;
    Ok(())
}

async fn create_resize_if_needed(file_name: &str) -> Result<(), Status> {
    let path = Path::new("static/images/maps_resized").join(&*file_name);
    // if thumbnail already exists, return Ok(())
    if path.exists() {
        return Ok(());
    }
    println!("Creating resize for map: {}", file_name);
    let img_path = Path::new("static/images/maps").join(file_name);
    let img = image::open(img_path.clone()).map_err(|_| Status::NotFound)?;
    let thumbnail_width = 2000;
    let thumbnail_height = 2000;
    let resized = img.resize(thumbnail_width, thumbnail_height, FilterType::Nearest);
    resized.save(path)
        .map_err(|_| Status::InternalServerError).map_err(|_| Status::InsufficientStorage)?;
    Ok(())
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

#[get("/favicon.ico")]
async fn favicon() -> Result<NamedFile, Status> {
    NamedFile::open("static/favicon.ico").await.map_err(|_| Status::NotFound)
}

#[rocket::post("/select_map/<map_name>")]
async fn select_map(
    map_name: &str,
    active_map: &State<ActiveMap>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let mut map_lock = active_map.lock().await;
    *map_lock = map_name.to_string();
    drop(map_lock);
    let _ = client_broadcast.send(
        serde_json::to_string(&ClientUpdate::Background(map_name.to_string()))
        .map_err(|_| Status::InternalServerError)?,
    );
    Ok(())
}

#[rocket::launch]
async fn rocket() -> _ {
    map_cleanup().await.expect("Map cleanup failed");
    let (client_broadcast, _) = broadcast::channel::<String>(32);
    let maps: Maps = Mutex::new(load_maps_state().await);
    let active_map: ActiveMap = Mutex::new(String::from("image.png"));
    rocket::build()
        .manage(maps)
        .manage(active_map)
        .manage(client_broadcast)
        .mount("/", routes![index, gm, static_files, active_map, favicon])
        .mount(
            "/api",
            routes![
                get_tokens,
                update_token_positions,
                modify_token,
                upload_token,
                token_register,
                get_token_size,
                set_token_size,
                get_grid_state,
                set_grid_state,
                fog_of_war,
                defog_area,
                refog_area,
                enable_fog,
                fog_of_war_enabled,
                get_web_socket,
                select_map
            ],
        )
        .mount("/select_map", routes![map_selection])
        .mount("/", FileServer::new(relative!("static"), Options::None)) // Serve static files
        .configure(rocket::Config::figment().merge(("port", 8001)))
        .configure(
            rocket::Config::figment().merge(rocket::figment::providers::Toml::file("Rocket.toml")),
        )
}
