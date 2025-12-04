#[macro_use] extern crate rocket;

use image::{GenericImageView, ImageBuffer, Rgba, RgbaImage};
use rocket::figment::providers::Format;
use rocket::State;
use rocket::fs::{FileServer, Options, TempFile, relative};
use rocket::http::{Header, Status};
use std::collections::HashMap;
use std::io::Cursor;
use std::str::FromStr;
use std::sync::Mutex;

use std::path::{PathBuf, Path};
use rocket::fs::NamedFile;
use rocket::serde::{Serialize, Deserialize, json::Json};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

use uuid::Uuid;

const FOG_RESOLUTION_REDUCTION: u32 = 10; 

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

#[rocket::get("/images/<path..>")]
pub async fn images(path: PathBuf) -> Option<NamedFile> {
    let mut path = Path::new(relative!("static/images")).join(path);
    print!("Serving file: {:?}", path);
    if path.is_dir() {
        path.push("index.html");
    }

    NamedFile::open(path).await.ok()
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
fn get_tokens(state: &State<TokenState>) -> Json<Vec<Token>> {
    let tokens = state.tokens.lock().unwrap();
    println!("Getting tokens: {:?}", *tokens);
    Json(tokens.clone())
}

#[rocket::post("/update_tokens", format = "json", data = "<updated_token>")]
fn update_token_positions(updated_token: Json<Token>, state: &State<TokenState>, clients: &State<ClientStates>) -> Json<Vec<Token>> {
    let mut tokens = state.tokens.lock().unwrap();
    println!("Tokens before update: {:?}", updated_token);
    let token = tokens.iter_mut().find(|token| updated_token.id == token.id);
    if let Some(token) = token {
        token.x = updated_token.x;
        token.y = updated_token.y;
    }
    println!("Tokens after update: {:?}", *tokens);
    for (_, client_state) in clients.lock().unwrap().iter_mut() {
        client_state.token_changed = true;
    }

    Json(tokens.clone()) // Return the updated state
}


#[rocket::post("/upload_token", data = "<file>")]
async fn upload_token(mut file: TempFile<'_>) -> Result<Json<Token>, Status> {

    // Create the directory if it doesn't exist
    let id = Uuid::new_v4();
    let token_image_path = Path::new("token_images").join(format!("{}.png", id)); // Use a unique naming scheme in practice
    let token_server_path = Path::new("static").join(token_image_path.clone());

    file.copy_to(token_server_path).await.map_err(|_| Status::InternalServerError)?; // Save the uploaded file

    // Create a new token and add it to the state
    let new_token = Token {
        path: token_image_path.to_str().unwrap().to_string(), // Use a unique path or modify logic for unique names
        id: id,
        x: 0.0, // Default position, modify as needed
        y: 0.0,
    };

    Ok(Json(new_token)) // Return the newly created token information
}

#[rocket::post("/token_register", format = "json", data = "<token>")]
fn token_register(token: Json<Token>, state: &State<TokenState>, clients: &State<ClientStates>) -> Status {
    let mut tokens = state.tokens.lock().unwrap();
    if tokens.iter().any(|t| t.id == token.id) {
        return Status::Conflict; // Token with this ID already exists
    }
    tokens.push(token.into_inner());
    for (_, client_state) in clients.lock().unwrap().iter_mut() {
        client_state.token_changed = true;
    }
    Status::Ok
}

#[rocket::get("/token_size")]
fn get_token_size(state: &State<TokenState>) -> Json<u32> {
    let token_size = state.token_size.load(Ordering::Relaxed);
    Json(token_size)
}

#[rocket::post("/token_size", format = "json", data = "<size>")]
fn set_token_size(size: Json<u32>, state: &State<TokenState>, clients: &State<ClientStates>) -> Status {
    state.token_size.store(*size, Ordering::Relaxed);
    for (_, client_state) in clients.lock().unwrap().iter_mut() {
        client_state.token_changed = true;
    }
    Status::Ok
}

#[rocket::post("/enable_fog", format = "json", data = "<enabled>")]
fn enable_fog(enabled: Json<bool>, state: &State<TokenState>, clients: &State<ClientStates>) -> Status {
    if let Ok(_) = state.fog_enabled.compare_exchange(!*enabled, *enabled, Ordering::Acquire, Ordering::Acquire) {
        for (_, client_state) in clients.lock().unwrap().iter_mut() {
            client_state.fog_changed = true;
        }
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
    let fog = state.fog.lock().unwrap();


    // Create a cursor to hold the output PNG bytes
    let mut buf: Vec<u8> = Vec::new();
    (*fog)
        .write_to(&mut Cursor::new(&mut buf), image::ImageFormat::WebP).unwrap();

    FogOfWar { pixels: buf, more: Header::new("Cache-Control", "no-cache")}
}

#[rocket::get("/client_state/<client_id>")]
fn get_client_state<'a>(client_id: &'a str, clients: &State<ClientStates>) -> Json<Option<ClientState>> {
    let clients_copy = clients.lock().unwrap();
    
    if let Ok(uuid) = Uuid::from_str(client_id) {
        let value = clients_copy.get(&uuid);
        if let Some(state) = value {
            print!("Client state for {}: {:?}\n", client_id, state);
            let result  = Json(Some(state.clone()));
            drop(clients_copy); // Release the lock before acquiring it again for mutation
            let mut clients = clients.lock().unwrap();
            let state = clients.get_mut(&uuid).unwrap();
            state.fog_changed = false;
            state.token_changed = false;
            state.background_changed = false;
            return result;
        }
    }
    return Json(None);
}

#[rocket::post("/defog", format = "json", data = "<area>")]
async fn defog_area(area: Json<Area>, state: &State<TokenState>, clients: &State<ClientStates>) -> Status {
    let mut fog = state.fog.lock().unwrap();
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
        clients.lock().unwrap().iter_mut().for_each(|(_, state)| {
            state.fog_changed = true;
        });
    }
    Status::Ok
}


#[rocket::get("/refog")]
async fn refog_area(state: &State<TokenState>, clients: &State<ClientStates>) -> Status {
    let mut fog = state.fog.lock().unwrap();
    let (width, height) = fog.dimensions();
    for y in 0..height {
        for x in 0..width {
            fog.put_pixel(x, y, Rgba([0, 0, 0, 255])); // Set to fully opaque black
        }
    }
    drop(fog);
    state.fog_enabled.store(true, Ordering::Relaxed);
    clients.lock().unwrap().iter_mut().for_each(|(_, state)| {
        state.fog_changed = true;
    });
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
            eprintln!("Failed to load image: {}", e);
        }
    };

    // Get dimensions

    // Create a new RGBA image
    let mut img: RgbaImage = ImageBuffer::new(width, height);

    // Set pixels: half transparent, half black
    for y in 0..height {
        for x in 0..width {
                img.put_pixel(x, y, Rgba([0, 0, 0, 255])); // Black pixel
        }
    }
    img
}

#[rocket::get("/client_id")]
fn get_client_id(state: &State<ClientStates>) -> Json<Uuid> {
    let mut client_states = state.lock().unwrap();
    let client_id = Uuid::new_v4();
    client_states.insert(client_id, ClientState {
        token_changed: true,
        background_changed: true,
        fog_changed: true,
    });
    Json(client_id)
}

#[rocket::launch]
fn rocket() -> _ {
    let initial_tokens = vec![
        Token { path: String::from("/token/arcadia_token.png"), id: Uuid::new_v4(), x: 100.0, y: 100.0 },
        Token { path: String::from("/token/elvion_token.png"), id: Uuid::new_v4(), x: 200.0, y: 200.0 },
    ];
    let client_states: ClientStates = Mutex::new(HashMap::new());
    rocket::build()
        .manage(TokenState { tokens: Mutex::new(initial_tokens), token_size: AtomicU32::new(50), fog: Mutex::new(create_image()), fog_enabled: AtomicBool::new(true) }) // Manage shared state
        .manage(client_states)
        .mount("/", routes![index, static_files, active_map])
        .mount("/api", routes![get_tokens, update_token_positions, upload_token, token_register, get_token_size, set_token_size, fog_of_war, defog_area, get_client_id, get_client_state, refog_area, enable_fog, fog_of_war_enabled]) 
        .mount("/", FileServer::new(relative!("static"), Options::None)) // Serve static files
        .configure(rocket::Config::figment().merge(("port", 8001)))
        .configure(rocket::Config::figment().merge(rocket::figment::providers::Toml::file("Rocket.toml")))
}
