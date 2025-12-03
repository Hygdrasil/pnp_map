#[macro_use] extern crate rocket;

use rocket::figment::providers::Format;
use rocket::form::Form;
use rocket::{Data, State};
use rocket::data::ByteUnit;
use rocket::fs::{FileServer, Options, TempFile, relative};
use rocket::http::Status;
use rocket::tokio::fs::File;
use std::sync::Mutex;

use std::path::{PathBuf, Path};
use rocket::fs::NamedFile;
use rocket::serde::{Serialize, Deserialize, json::Json};

use uuid::Uuid;

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Token {
    path: String,
    id : Uuid,
    x: f32, // X position
    y: f32, // Y position
}

struct TokenState {
    tokens: Mutex<Vec<Token>>, // Stores token information
    token_size: Mutex<f32>,
}

#[derive(FromForm)]
struct Upload<'f> {
    file: TempFile<'f>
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

#[rocket::get("/images/active_map")]
async fn active_map() -> Option<NamedFile> {
    NamedFile::open(Path::new("static/images/image.png")).await.ok()
}
#[get("/tokens")]
fn get_tokens(state: &State<TokenState>) -> Json<Vec<Token>> {
    let tokens = state.tokens.lock().unwrap();
    println!("Getting tokens: {:?}", *tokens);
    Json(tokens.clone())
}

#[rocket::post("/update_tokens", format = "json", data = "<updated_token>")]
fn update_token_positions(updated_token: Json<Token>, state: &State<TokenState>) -> Json<Vec<Token>> {
    let mut tokens = state.tokens.lock().unwrap();
    println!("Tokens before update: {:?}", updated_token);
    let token = tokens.iter_mut().find(|token| updated_token.id == token.id);
    if let Some(token) = token {
        token.x = updated_token.x;
        token.y = updated_token.y;
    }
     println!("Tokens after update: {:?}", *tokens);

    Json(tokens.clone()) // Return the updated state
}

/* 
#[rocket::post("/upload_token", data = "<file>")]
async fn upload_token(mut file: TempFile<'_>) -> std::io::Result<()>  {

    println!("form.file = {:?}", file);

    file.persist_to("/tmp/file.txt").await?;

    Ok(())
}*/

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
fn token_register(token: Json<Token>, state: &State<TokenState>) -> Status {
    let mut tokens = state.tokens.lock().unwrap();
    if tokens.iter().any(|t| t.id == token.id) {
        return Status::Conflict; // Token with this ID already exists
    }
    tokens.push(token.into_inner());
    Status::Ok
}

#[rocket::get("/token_size")]
fn get_token_size(state: &State<TokenState>) -> Json<f32> {
    let token_size = state.token_size.lock().unwrap();
    Json(*token_size)
}

#[rocket::post("/token_size", format = "json", data = "<size>")]
fn set_token_size(size: Json<f32>, state: &State<TokenState>) -> Status {
    let mut token_size = state.token_size.lock().unwrap();
    *token_size = *size;
    Status::Ok
}

#[rocket::launch]
fn rocket() -> _ {
    let initial_tokens = vec![
        Token { path: String::from("/token/arcadia_token.png"), id: Uuid::new_v4(), x: 100.0, y: 100.0 },
        Token { path: String::from("/token/elvion_token.png"), id: Uuid::new_v4(), x: 200.0, y: 200.0 },
    ];
    rocket::build()
        .manage(TokenState { tokens: Mutex::new(initial_tokens), token_size: Mutex::new(50.0) }) // Manage shared state
        .mount("/", routes![index, static_files, active_map])
        .mount("/api", routes![get_tokens, update_token_positions, upload_token, token_register, get_token_size, set_token_size]) 
        .mount("/", FileServer::new(relative!("static"), Options::None)) // Serve static files
        .configure(rocket::Config::figment().merge(("port", 8001)))
        .configure(rocket::Config::figment().merge(rocket::figment::providers::Toml::file("Rocket.toml")))
}
