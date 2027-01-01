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
use std::time::{SystemTime, UNIX_EPOCH};

use image_hasher::HasherConfig;
use rocket::fs::NamedFile;
use rocket::serde::{Deserialize, Serialize, json::Json};
use std::path::{Path, PathBuf};

#[cfg(test)]
use ts_rs::TS;
use uuid::Uuid;

type ClientBroadcast = broadcast::Sender<String>;

mod db;
mod embeddings;
mod fog;
mod manage;
mod maps;
mod settings;
mod token_images;
mod upright;
mod tokens;

use db::{load_maps_state, store_maps_state};
use fog::{Area, Modification, Point};
use maps::{is_token_image, Draw, UnsyncedMaps};
use tokens::{InitiativeOrder, InitiativeUpdate, Stats, Token};

type Maps = Mutex<UnsyncedMaps>;
type ActiveMap = Mutex<String>;
type InitiativeSelection = Mutex<Option<Uuid>>;
type ActiveMovements = Mutex<HashMap<String, ActiveMovement>>;
type MovementSequences = Mutex<HashMap<String, u64>>;

#[derive(Clone, Serialize, Deserialize, Debug)]
#[cfg_attr(test, derive(TS))]
#[cfg_attr(test, ts(export))]
struct MovementPoint {
    x: f32,
    y: f32,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[cfg_attr(test, derive(TS))]
#[cfg_attr(test, ts(export))]
struct ActiveMovement {
    movement_id: String,
    #[cfg_attr(test, ts(type = "number"))]
    sequence: u64,
    token_id: String,
    path: Vec<MovementPoint>,
    #[cfg_attr(test, ts(type = "number"))]
    start_at: u64,
    #[cfg_attr(test, ts(type = "number"))]
    duration_ms: u64,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(TS))]
#[cfg_attr(test, ts(export))]
struct StartMovementRequest {
    token_id: String,
    path: Vec<MovementPoint>,
    #[cfg_attr(test, ts(type = "number"))]
    duration_ms: u64,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(TS))]
#[cfg_attr(test, ts(export))]
struct CancelMovementRequest {
    token_id: String,
    movement_id: String,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(TS))]
#[cfg_attr(test, ts(export))]
struct InitiativeSelectionUpdate {
    token_id: Option<Uuid>,
}

fn unix_time_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64
}

#[derive(Responder)]
#[response(status = 200, content_type = "image/webp")]
struct ImageResponse {
    pixels: Vec<u8>,
    more: Header<'static>,
}

#[derive(Responder)]
#[response(status = 200, content_type = "image/jpeg")]
struct JpegImageResponse {
    pixels: Vec<u8>,
    more: Header<'static>,
}

#[derive(Serialize, Deserialize, Debug)]
#[cfg_attr(test, derive(TS))]
#[cfg_attr(test, ts(export))]
enum ClientUpdate {
    Fog(bool),                   // true = enabled, false = disabled
    Background(String),          // Path to background image
    Token(Token),                // Updated token positions
    TokenMove(TokenMovePreview), // In-progress token movement, not persisted
    MovementStarted(ActiveMovement),
    MovementCancelled {
        movement_id: String,
        token_id: String,
        #[cfg_attr(test, ts(type = "number"))]
        sequence: u64,
        position: MovementPoint,
    },
    MovementCompleted {
        movement_id: String,
        token_id: String,
        #[cfg_attr(test, ts(type = "number"))]
        sequence: u64,
    },
    Removed(String),             // Token ID of removed token
    TokenSize(u32),              // Updated token size
    GridState(bool),             // true = grid active, false = grid inactive
    Draw(Draw),                  // New drawing data
    Initiative(InitiativeOrder), // Updated initiative order
    Stats {
        token_id: Uuid,
        stats: Stats,
    },
    InitiativeTokenSelected(Option<Uuid>),
    Shutdown, // Signal to stop the client (e.g., on server shutdown)
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[cfg_attr(test, derive(TS))]
#[cfg_attr(test, ts(export))]
struct TokenMovePreview {
    mover_id: String,
    token_id: String,
    x: f32,
    y: f32,
    path: Vec<TokenMoveCell>,
    #[cfg_attr(test, ts(type = "number"))]
    sequence: u64,
    active: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[cfg_attr(test, derive(TS))]
#[cfg_attr(test, ts(export))]
struct TokenMoveCell {
    column: i32,
    row: i32,
}

fn interpolate_path(path: &[MovementPoint], progress: f32) -> MovementPoint {
    if path.len() < 2 {
        return path
            .first()
            .cloned()
            .unwrap_or(MovementPoint { x: 0.0, y: 0.0 });
    }

    let lengths: Vec<f32> = path
        .windows(2)
        .map(|pair| (pair[1].x - pair[0].x).hypot(pair[1].y - pair[0].y))
        .collect();
    let total: f32 = lengths.iter().sum();

    if total <= 0.0 {
        return path.last().unwrap().clone();
    }

    let mut distance = progress.clamp(0.0, 1.0) * total;
    for (index, length) in lengths.iter().enumerate() {
        if distance <= *length || index == lengths.len() - 1 {
            let t = if *length <= 0.0 {
                1.0
            } else {
                (distance / *length).clamp(0.0, 1.0)
            };
            return MovementPoint {
                x: path[index].x + (path[index + 1].x - path[index].x) * t,
                y: path[index].y + (path[index + 1].y - path[index].y) * t,
            };
        }
        distance -= *length;
    }

    path.last().unwrap().clone()
}

#[get("/server_time")]
fn server_time() -> Json<u64> {
    Json(unix_time_ms())
}

#[post("/movement/start", format = "json", data = "<request>")]
async fn start_movement(
    request: Json<StartMovementRequest>,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    movements: &State<ActiveMovements>,
    sequences: &State<MovementSequences>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let request = request.into_inner();
    if request.path.len() < 2
        || request.path.len() > 512
        || request.duration_ms == 0
        || request.duration_ms > 30_000
        || request.path.iter().any(|point| {
            !point.x.is_finite()
                || !point.y.is_finite()
                || !(0.0..=1.0).contains(&point.x)
                || !(0.0..=1.0).contains(&point.y)
        })
    {
        return Err(Status::BadRequest);
    }

    // Both movement endpoints lock in this order to keep replacement and
    // cancellation atomic for a token.
    let mut active = movements.lock().await;
    let map_name = active_map.lock().await.clone();
    let mut maps_guard = maps.lock().await;
    let (token, path) = maps_guard
        .access_mut(&map_name, |map_state| {
            let token = map_state
                .tokens
                .iter_mut()
                .find(|token| token.id.to_string() == request.token_id)
                .ok_or(Status::NotFound)?;

            let mut path = request.path.clone();
            path[0] = MovementPoint {
                x: token.x,
                y: token.y,
            };
            let final_position = path.last().unwrap();
            token.x = final_position.x;
            token.y = final_position.y;
            Ok((token.clone(), path))
        })
        .await?;

    let mut sequence_guard = sequences.lock().await;
    let sequence = sequence_guard.entry(request.token_id.clone()).or_insert(0);
    *sequence += 1;
    let current_sequence = *sequence;
    drop(sequence_guard);

    let movement = ActiveMovement {
        movement_id: Uuid::new_v4().to_string(),
        sequence: current_sequence,
        token_id: request.token_id.clone(),
        path,
        start_at: unix_time_ms() + 250,
        duration_ms: request.duration_ms,
    };
    active.insert(request.token_id, movement.clone());

    let token_message = serde_json::to_string(&ClientUpdate::Token(token))
        .map_err(|_| Status::InternalServerError)?;
    let movement_message = serde_json::to_string(&ClientUpdate::MovementStarted(movement))
        .map_err(|_| Status::InternalServerError)?;
    let _ = client_broadcast.send(token_message);
    let _ = client_broadcast.send(movement_message);

    drop(maps_guard);
    drop(active);
    store_maps_state(maps).await;
    Ok(())
}

#[post("/movement/cancel", format = "json", data = "<request>")]
async fn cancel_movement(
    request: Json<CancelMovementRequest>,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    movements: &State<ActiveMovements>,
    sequences: &State<MovementSequences>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let request = request.into_inner();
    let mut active = movements.lock().await;
    let movement = active
        .get(&request.token_id)
        .filter(|movement| movement.movement_id == request.movement_id)
        .cloned()
        .ok_or(Status::Conflict)?;

    let elapsed = unix_time_ms().saturating_sub(movement.start_at);
    if elapsed >= movement.duration_ms {
        active.remove(&request.token_id);
        return Err(Status::Conflict);
    }
    let position = interpolate_path(&movement.path, elapsed as f32 / movement.duration_ms as f32);

    let map_name = active_map.lock().await.clone();
    let token = maps
        .lock()
        .await
        .access_mut(&map_name, |map_state| {
            let token = map_state
                .tokens
                .iter_mut()
                .find(|token| token.id.to_string() == request.token_id)
                .ok_or(Status::NotFound)?;
            token.x = position.x;
            token.y = position.y;
            Ok(token.clone())
        })
        .await?;

    active.remove(&request.token_id);
    let mut sequence_guard = sequences.lock().await;
    let sequence = sequence_guard.entry(request.token_id.clone()).or_insert(0);
    *sequence += 1;
    let sequence = *sequence;
    drop(sequence_guard);

    let token_message = serde_json::to_string(&ClientUpdate::Token(token))
        .map_err(|_| Status::InternalServerError)?;
    let cancelled_message = serde_json::to_string(&ClientUpdate::MovementCancelled {
        movement_id: request.movement_id,
        token_id: request.token_id,
        sequence,
        position,
    })
    .map_err(|_| Status::InternalServerError)?;
    let _ = client_broadcast.send(token_message);
    let _ = client_broadcast.send(cancelled_message);

    drop(active);
    store_maps_state(maps).await;
    Ok(())
}

#[get("/")]
async fn index() -> Option<NamedFile> {
    NamedFile::open(Path::new("static/page/index.html"))
        .await
        .ok()
}

#[get("/gm")]
async fn gm() -> Option<NamedFile> {
    NamedFile::open(Path::new("static/page/index.html"))
        .await
        .ok()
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
async fn get_tokens(
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
) -> Result<Json<Vec<Token>>, Status> {
    let active_map = active_map.lock().await;
    let tokens = maps
        .lock()
        .await
        .access(&active_map, |map_state| map_state.tokens.clone())
        .await;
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
    let active_map = active_map.lock().await;
    let token = maps
        .lock()
        .await
        .access_mut(&active_map, |map_state| {
            let tokens = &mut map_state.tokens;
            let token = tokens
                .iter_mut()
                .find(|token| token.id.to_string() == token_id)
                .ok_or(Status::NotFound)?;
            token.x = position.x;
            token.y = position.y;
            Ok(token.clone())
        })
        .await?;

    let message = serde_json::to_string(&ClientUpdate::Token(token))
        .expect("Failed to serialize token update message");
    let _ = client_broadcast.send(message);
    store_maps_state(maps).await;
    Ok(())
}

#[rocket::post("/token_move_preview", format = "json", data = "<preview>")]
async fn token_move_preview(
    preview: Json<TokenMovePreview>,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    if preview.active {
        let active_map = active_map.lock().await;
        let token_exists = maps
            .lock()
            .await
            .access(&active_map, |map_state| {
                map_state
                    .tokens
                    .iter()
                    .any(|token| token.id.to_string() == preview.token_id)
            })
            .await;
        if !token_exists {
            return Err(Status::NotFound);
        }
    }

    let message = serde_json::to_string(&ClientUpdate::TokenMove(preview.into_inner()))
        .expect("Failed to serialize token movement preview");
    let _ = client_broadcast.send(message);
    Ok(())
}

#[rocket::post("/modify_token/<token_id>", format = "json", data = "<modification>")]
async fn modify_token(
    token_id: &str,
    modification: Json<tokens::Modification>,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    initiative_selection: &State<InitiativeSelection>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let modification = *modification;
    let active_map = active_map.lock().await;
    if modification == tokens::Modification::Remove {
        let (initiative, removed_token_id) = maps
            .lock()
            .await
            .access_mut(&active_map, |map_state| {
                let tokens = &mut map_state.tokens;
                let index = tokens
                    .iter()
                    .position(|token| token.id.to_string() == token_id)
                    .ok_or(Status::NotFound)?;
                let removed_token = tokens.remove(index);
                map_state.initiative.remove(removed_token.id);
                Ok((map_state.initiative.clone(), removed_token.id))
            })
            .await?;
        let message = serde_json::to_string(&ClientUpdate::Removed(token_id.to_string()))
            .expect("Failed to serialize token removal message");
        let _ = client_broadcast.send(message);
        let selection_cleared = {
            let mut selected = initiative_selection.lock().await;
            if *selected == Some(removed_token_id) {
                *selected = None;
                true
            } else {
                false
            }
        };
        if selection_cleared {
            let selection_message =
                serde_json::to_string(&ClientUpdate::InitiativeTokenSelected(None))
                    .expect("Failed to serialize initiative selection update message");
            let _ = client_broadcast.send(selection_message);
        }
        let initiative_message = serde_json::to_string(&ClientUpdate::Initiative(initiative))
            .expect("Failed to serialize initiative update message");
        let _ = client_broadcast.send(initiative_message);
    } else {
        let token = maps
            .lock()
            .await
            .access_mut(&active_map, |map_state| {
                let tokens = &mut map_state.tokens;
                let token = tokens
                    .iter_mut()
                    .find(|token| token.id.to_string() == token_id)
                    .ok_or(Status::NotFound)?;
                token.apply_modification(&modification);
                Ok(token.clone())
            })
            .await?;
        // A stats update also refreshes the HP shown in the initiative list.
        let update = if modification == tokens::Modification::ToggleDead {
            ClientUpdate::Stats {
                token_id: token.id,
                stats: token.stats,
            }
        } else {
            ClientUpdate::Token(token)
        };
        let message = serde_json::to_string(&update)
            .expect("Failed to serialize token modification message");
        let _ = client_broadcast.send(message);
    }
    store_maps_state(maps).await;
    Ok(())
}

fn calculate_image_hash(image_path: &Path) -> Result<String, Status> {
    let hasher = HasherConfig::new().to_hasher();
    let img = image::open(image_path).map_err(|_| Status::InternalServerError)?;
    let img_buffer = img.to_rgba8();
    let hash = hasher.hash_image(&img_buffer);
    Ok(hash.to_base64())
}

#[rocket::post("/upload_map", data = "<file>")]
async fn upload_map(mut file: TempFile<'_>) -> Result<(), Status> {
    let name = match file.name() {
        Some(name) => name.to_string(),
        None => {
            let extension = file
                .content_type()
                .ok_or(Status::BadRequest)?
                .extension()
                .ok_or(Status::BadRequest)?
                .to_string();
            let id = Uuid::new_v4();
            let name = format!("{}.{}", id, extension);
            name
        }
    };
    let path = Path::new("static/images/maps").join(&name);
    if path.exists() {
        return Err(Status::Conflict);
    }

    file.copy_to(path.clone())
        .await
        .map_err(|_| Status::InternalServerError)?;
    if upright::upright_file(&path).is_err() {
        let _ = fs::remove_file(&path).await;
        return Err(Status::BadRequest);
    }
    create_thumbnail_if_needed(&name).await?;
    create_resize_if_needed(&name).await?;
    Ok(())
}

#[rocket::post("/upload_token", data = "<file>")]
async fn upload_token(mut file: TempFile<'_>) -> Result<Json<Token>, Status> {
    let extension = file
        .content_type()
        .ok_or(Status::BadRequest)?
        .extension()
        .ok_or(Status::BadRequest)?
        .to_string();
    let id = Uuid::new_v4();

    let token_image_path = Path::new("images/token/uploads").join(format!("{}.{}", id, extension));
    let token_server_path = Path::new("static").join(token_image_path.clone());
    file.copy_to(token_server_path.clone())
        .await
        .map_err(|_| Status::InternalServerError)?;

    let hash = upright::upright_file(&token_server_path)
        .map_err(|_| Status::BadRequest)
        .and_then(|()| calculate_image_hash(token_server_path.as_path()));
    let hash = match hash {
        Ok(hash) => hash,
        Err(_) => {
            let _ = fs::remove_file(token_server_path.clone()).await;
            return Err(Status::BadRequest);
        }
    };
    let hash_path = Path::new("images/token/uploads").join(format!("{}.{}", hash, extension));
    let hash_server_path = Path::new("static").join(hash_path.clone());
    if !hash_server_path.exists() {
        println!(
            "Storing uploaded token at {:?} {:?}",
            hash_path, token_server_path
        );
        fs::rename(token_server_path, hash_server_path)
            .await
            .map_err(|_| Status::InsufficientStorage)?;
    } else {
        fs::remove_file(token_server_path)
            .await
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
        hidden: true,
        rotation: 0.0,
        size: 1.0,
        stats: Stats::new(),
    };

    Ok(Json(new_token))
}

/// Token images which are already on the server: PC tokens first, then uploads.
#[get("/token_library")]
fn token_library() -> Json<Vec<String>> {
    let mut library = Vec::new();
    for dir in ["images/token/players", "images/token/uploads"] {
        let mut found = Vec::new();
        // Token hashes may contain '/', so uploads can be nested.
        let mut pending = vec![Path::new("static").join(dir)];
        while let Some(current) = pending.pop() {
            for entry in std::fs::read_dir(current).into_iter().flatten().flatten() {
                let path = entry.path();
                if entry.file_name().to_string_lossy().starts_with('.') {
                    continue;
                }
                if path.is_dir() {
                    pending.push(path);
                } else if is_token_image(&path)
                    && let Some(name) = path.strip_prefix("static").ok().and_then(Path::to_str)
                {
                    found.push(name.to_string());
                }
            }
        }
        found.sort();
        library.append(&mut found);
    }
    Json(library)
}

/// A new token for an image of the library, to be placed with `token_register`.
#[rocket::post("/library_token?<path>")]
fn library_token(path: &str) -> Result<Json<Token>, Status> {
    Ok(Json(Token {
        path: token_images::validate_token_image_path(path)?,
        id: Uuid::new_v4(),
        x: 0.0,
        y: 0.0,
        hidden: true,
        rotation: 0.0,
        size: 1.0,
        stats: Stats::new(),
    }))
}

#[rocket::post("/token_register", format = "json", data = "<token>")]
async fn token_register(
    token: Json<Token>,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let mut token = token.into_inner();
    token.path = token_images::validate_token_image_path(&token.path)?;
    let active_map = active_map.lock().await;
    let initiative = maps
        .lock()
        .await
        .access_mut(&active_map, |map_state| {
            let tokens = &mut map_state.tokens;
            if tokens.iter().any(|t| token.matching_id(t)) {
                return Err(Status::Conflict);
            }
            tokens.push(token.clone());
            map_state.initiative.insert(token.id);
            Ok(map_state.initiative.clone())
        })
        .await?;
    let message = serde_json::to_string(&ClientUpdate::Token(token))
        .expect("Failed to serialize token update message");
    let _ = client_broadcast.send(message);
    let initiative_message = serde_json::to_string(&ClientUpdate::Initiative(initiative))
        .expect("Failed to serialize initiative update message");
    let _ = client_broadcast.send(initiative_message);
    store_maps_state(maps).await;
    Ok(())
}

#[rocket::get("/token_size")]
async fn get_token_size(
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
) -> Result<Json<u32>, Status> {
    let active_map = active_map.lock().await;
    let token_size = maps
        .lock()
        .await
        .access(&active_map, |map_state| map_state.token_size)
        .await;
    Ok(Json(token_size))
}

#[rocket::post("/token_size", format = "json", data = "<size>")]
async fn set_token_size(
    size: Json<u32>,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let active_map = active_map.lock().await;
    maps.lock()
        .await
        .access_mut(&active_map, |map_state| {
            map_state.token_size = *size;
        })
        .await;

    let message = serde_json::to_string(&ClientUpdate::TokenSize(*size))
        .expect("Failed to serialize token size update message");
    let _ = client_broadcast.send(message);
    store_maps_state(maps).await;
    Ok(())
}

#[rocket::get("/grid_state")]
async fn get_grid_state(
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
) -> Result<Json<bool>, Status> {
    let active_map = active_map.lock().await;
    let grid_state = maps
        .lock()
        .await
        .access(&active_map, |map_state| map_state.grid_active)
        .await;
    Ok(Json(grid_state))
}

#[rocket::post("/grid_state", format = "json", data = "<state>")]
async fn set_grid_state(
    state: Json<bool>,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let active_map = active_map.lock().await;
    maps.lock()
        .await
        .access_mut(&active_map, |map_state| {
            map_state.grid_active = *state;
        })
        .await;

    let message = serde_json::to_string(&ClientUpdate::GridState(*state))
        .expect("Failed to serialize grid state update message");
    let _ = client_broadcast.send(message);
    store_maps_state(maps).await;
    Ok(())
}

#[rocket::post("/enable_fog", format = "json", data = "<enabled>")]
async fn enable_fog(
    enabled: Json<bool>,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let active_map = active_map.lock().await;
    maps.lock()
        .await
        .access_mut(&active_map, |map_state| {
            if map_state.fog_enabled != *enabled {
                map_state.fog_enabled = *enabled;
                let message = serde_json::to_string(&ClientUpdate::Fog(*enabled))
                    .expect("Failed to serialize fog update message");
                let _ = client_broadcast.send(message);
            }
        })
        .await;
    store_maps_state(maps).await;
    Ok(())
}

#[get("/fog_of_war_enabled")]
async fn fog_of_war_enabled(
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
) -> Result<Json<bool>, Status> {
    let active_map = active_map.lock().await;
    let fog_enabled = maps
        .lock()
        .await
        .access(&active_map, |map_state| map_state.fog_enabled)
        .await;
    Ok(Json(fog_enabled))
}

#[rocket::get("/fog_of_war")]
async fn fog_of_war(
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
) -> Result<ImageResponse, Status> {
    let active_map = active_map.lock().await;

    maps.lock()
        .await
        .access(&active_map, |map_state| {
            let mut buf: Vec<u8> = Vec::new();
            let fog = &map_state.fog;
            fog.write_to(&mut Cursor::new(&mut buf), image::ImageFormat::WebP)
                .expect("Failed to write image to temporary buffer");

            Ok(ImageResponse {
                pixels: buf,
                more: Header::new("Cache-Control", "no-cache"),
            })
        })
        .await
}

#[rocket::post("/defog", format = "json", data = "<area>")]
async fn defog_area(
    area: Json<Area>,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let active_map = active_map.lock().await;
    let modification = maps
        .lock()
        .await
        .access_mut(&active_map, |map_state| {
            map_state.fog_enabled = true;
            map_state.fog.clear(&area).map_err(|_| Status::BadRequest)
        })
        .await?;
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
    let active_map = active_map.lock().await;
    maps.lock()
        .await
        .access_mut(&active_map, |map_state| {
            map_state.fog_enabled = true;
            map_state
                .fog
                .refog()
                .map_err(|_| Status::InternalServerError)
        })
        .await?;

    let message = serde_json::to_string(&ClientUpdate::Fog(true))
        .expect("Failed to serialize fog update message");
    let _ = client_broadcast.send(message);

    Ok(())
}

#[get("/ws")]
async fn get_web_socket<'a>(
    socket: WebSocket,
    client_broadcast: &'a State<ClientBroadcast>,
    initiative_selection: &State<InitiativeSelection>,
) -> Channel<'a> {
    let mut server_receiver = client_broadcast.subscribe();
    let selected_token_id = *initiative_selection.lock().await;
    let initial_selection_message =
        serde_json::to_string(&ClientUpdate::InitiativeTokenSelected(selected_token_id))
            .expect("Failed to serialize initial initiative selection");
    socket.channel(
        move |mut stream_to_client: rocket_ws::stream::DuplexStream| {
            Box::pin(async move {
                let _ = stream_to_client
                    .send(rocket_ws::Message::text(&initial_selection_message))
                    .await;
                loop {
                    match server_receiver.recv().await {
                        Ok(message) => {
                            let _ = stream_to_client
                                .send(rocket_ws::Message::text(&message))
                                .await;
                            if message == serde_json::to_string(&ClientUpdate::Shutdown).unwrap() {
                                println!("Received shutdown signal, closing WebSocket connection");
                                break;
                            }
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
    if !maps_path.exists() {
        fs::create_dir_all(maps_path)
            .await
            .map_err(|_| Status::InternalServerError)?;
    }

    let mut entries = fs::read_dir(maps_path)
        .await
        .expect("Failed to read maps directory");
    let mut broken_files = Vec::new();

    while let Some(entry) = entries
        .next_entry()
        .await
        .map_err(|_| Status::InternalServerError)?
    {
        let file_name = entry.file_name().to_string_lossy().into_owned();
        let thumbnail_result = create_thumbnail_if_needed(&file_name).await;
        let resize_result = create_resize_if_needed(&file_name).await;

        if thumbnail_result.is_err() || resize_result.is_err() {
            broken_files.push(file_name);
        }
    }

    if !broken_files.is_empty() {
        eprintln!(
            "ERROR: Failed to create thumbnail and/or resized image for map files: {}",
            broken_files.join(", ")
        );
    }

    Ok(())
}

async fn create_thumbnail_if_needed(file_name: &str) -> Result<(), Status> {
    let path = Path::new("static/images/maps_token");
    if !path.exists() {
        fs::create_dir_all(path)
            .await
            .map_err(|_| Status::InternalServerError)?;
    }
    let path = Path::new("static/images/maps_token").join(file_name);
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
    resized
        .save(path)
        .map_err(|_| Status::InternalServerError)
        .map_err(|_| Status::InsufficientStorage)?;
    Ok(())
}

async fn create_resize_if_needed(file_name: &str) -> Result<(), Status> {
    let path = Path::new("static/images/maps_resized");
    if !path.exists() {
        fs::create_dir_all(path)
            .await
            .map_err(|_| Status::InternalServerError)?;
    }

    let path = path.join(file_name);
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
    resized
        .save(path)
        .map_err(|_| Status::InternalServerError)
        .map_err(|_| Status::InsufficientStorage)?;
    Ok(())
}

#[get("/map_selection")]
async fn map_selection() -> Result<Json<Vec<String>>, Status> {
    let path = "static/images/maps";
    if !Path::new(path).exists() {
        fs::create_dir_all(path)
            .await
            .map_err(|_| Status::InternalServerError)?;
    }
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
    NamedFile::open("static/page/favicon.ico")
        .await
        .map_err(|_| Status::NotFound)
}

#[rocket::post("/select_map/<map_name>")]
async fn select_map(
    map_name: &str,
    active_map: &State<ActiveMap>,
    initiative_selection: &State<InitiativeSelection>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let mut map_lock = active_map.lock().await;
    *map_lock = map_name.to_string();
    *initiative_selection.lock().await = None;
    drop(map_lock);
    let _ = client_broadcast.send(
        serde_json::to_string(&ClientUpdate::Background(map_name.to_string()))
            .map_err(|_| Status::InternalServerError)?,
    );
    let _ = client_broadcast.send(
        serde_json::to_string(&ClientUpdate::InitiativeTokenSelected(None))
            .map_err(|_| Status::InternalServerError)?,
    );
    Ok(())
}

#[rocket::post("/drawing", format = "json", data = "<draw>")]
async fn drawing_update(
    draw: Json<Draw>,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let map_name = active_map.lock().await.clone();
    maps.lock()
        .await
        .access_mut(&map_name, |map_state| {
            map_state.draws.push((*draw).clone());
        })
        .await;
    let _ = client_broadcast.send(
        serde_json::to_string(&ClientUpdate::Draw(draw.into_inner()))
            .map_err(|_| Status::InternalServerError)?,
    );
    store_maps_state(maps).await;
    Ok(())
}

#[get("/drawing")]
async fn drawing(
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
) -> Result<Json<Vec<Draw>>, Status> {
    let map_name = active_map.lock().await.clone();
    maps.lock()
        .await
        .access(&map_name, |map_state| Ok(Json(map_state.draws.clone())))
        .await
}

#[get("/initiative")]
async fn initiative(
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
) -> Result<Json<InitiativeOrder>, Status> {
    let map_name = active_map.lock().await.clone();
    maps.lock()
        .await
        .access(&map_name, |map_state| {
            Ok(Json(map_state.initiative.clone()))
        })
        .await
}

#[rocket::get("/initiative/image?<background>")]
async fn initiative_order_image(
    background: String,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
) -> Result<JpegImageResponse, Status> {
    let background_color = parse_css_rgb_color(&background)?;
    let map_name = active_map.lock().await.clone();
    if Path::new(&map_name)
        .file_name()
        .and_then(|name| name.to_str())
        != Some(map_name.as_str())
    {
        return Err(Status::NotFound);
    }

    let ordered_tokens = maps
        .lock()
        .await
        .access(&map_name, |map_state| {
            map_state
                .initiative
                .as_slice()
                .iter()
                .filter_map(|entry| {
                    map_state
                        .tokens
                        .iter()
                        .find(|token| token.id == entry.token_id)
                        .map(|token| token.path.clone())
                })
                .collect::<Vec<_>>()
        })
        .await;

    let image =
        token_images::create_initiative_order_image(&ordered_tokens, background_color, 1920, 462)
            .map_err(|error| {
            eprintln!("Failed to create initiative image for {map_name}: {error}");
            Status::InternalServerError
        })?;

    let mut pixels = Vec::new();
    image::DynamicImage::ImageRgba8(image)
        .into_rgb8()
        .write_to(&mut Cursor::new(&mut pixels), image::ImageFormat::Jpeg)
        .map_err(|error| {
            eprintln!("Failed to encode initiative image for {map_name}: {error}");
            Status::InternalServerError
        })?;

    Ok(JpegImageResponse {
        pixels,
        more: Header::new("Cache-Control", "no-cache"),
    })
}

fn parse_css_rgb_color(value: &str) -> Result<image::Rgba<u8>, Status> {
    let (function, components) = value.split_once('(').ok_or(Status::BadRequest)?;
    if !matches!(function.trim(), "rgb" | "rgba") {
        return Err(Status::BadRequest);
    }
    let components = components
        .strip_suffix(')')
        .ok_or(Status::BadRequest)?
        .split(',')
        .take(3)
        .map(|component| {
            component
                .trim()
                .parse::<u8>()
                .map_err(|_| Status::BadRequest)
        })
        .collect::<Result<Vec<_>, _>>()?;
    let [red, green, blue] = components.as_slice() else {
        return Err(Status::BadRequest);
    };
    Ok(image::Rgba([*red, *green, *blue, 255]))
}

#[rocket::post("/initiative", format = "json", data = "<initiative>")]
async fn initiative_update(
    initiative: Json<InitiativeUpdate>,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let initiative_update = initiative.into_inner();
    let map_name = active_map.lock().await.clone();
    let (initiative, stats) = maps
        .lock()
        .await
        .access_mut(&map_name, |map_state| {
            if !map_state
                .tokens
                .iter()
                .any(|token| token.id == initiative_update.token_id)
            {
                return Err(Status::NotFound);
            }
            map_state.initiative.update(&initiative_update);
            let stats = map_state
                .tokens
                .iter_mut()
                .find(|token| token.id == initiative_update.token_id)
                .map(|token| &mut token.stats)
                .ok_or(Status::NotFound)?;
            let stats = stats.update(&initiative_update);

            Ok((map_state.initiative.clone(), stats))
        })
        .await?;

    if let Some(stats) = stats {
        let _ = client_broadcast.send(
            serde_json::to_string(&ClientUpdate::Stats {
                token_id: initiative_update.token_id.clone(),
                stats,
            })
            .map_err(|_| Status::InternalServerError)?,
        );
    }

    let _ = client_broadcast.send(
        serde_json::to_string(&ClientUpdate::Initiative(initiative))
            .map_err(|_| Status::InternalServerError)?,
    );

    store_maps_state(maps).await;
    Ok(())
}

#[rocket::post("/initiative/selection", format = "json", data = "<selection>")]
async fn initiative_selection_update(
    selection: Json<InitiativeSelectionUpdate>,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    initiative_selection: &State<InitiativeSelection>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Status> {
    let token_id = selection.into_inner().token_id;
    let map_name = active_map.lock().await;
    if let Some(token_id) = token_id {
        maps.lock()
            .await
            .access(map_name.as_str(), |map_state| {
                if map_state
                    .initiative
                    .as_slice()
                    .iter()
                    .any(|entry| entry.token_id == token_id)
                {
                    Ok(())
                } else {
                    Err(Status::NotFound)
                }
            })
            .await?;
    }

    *initiative_selection.lock().await = token_id;
    let message = serde_json::to_string(&ClientUpdate::InitiativeTokenSelected(token_id))
        .map_err(|_| Status::InternalServerError)?;
    let _ = client_broadcast.send(message);
    Ok(())
}
async fn shutdown_signal(shutdown: rocket::Shutdown, client_broadcast: broadcast::Sender<String>) {
    rocket::tokio::signal::ctrl_c()
        .await
        .expect("failed to listen for event");
    println!("Ctrl+C received, shutting down Rocket...");
    // Optionally notify clients
    let _ = client_broadcast.send(serde_json::to_string(&ClientUpdate::Shutdown).unwrap());
    shutdown.notify();
}

fn normalize_token_paths(maps: &mut UnsyncedMaps) {
    for map_state in maps.inner_mut().values_mut() {
        for token in &mut map_state.tokens {
            match token_images::validate_token_image_path(&token.path) {
                Ok(path) => token.path = path,
                Err(error) => eprintln!("Could not resolve token image {}: {error}", token.path),
            }
        }
    }
}

/// With the `local-only` feature, binds to 127.0.0.1. Without it, returns the builder unchanged.
/// Called after Rocket.toml is merged, so it overrides the address set there.
fn local_bind(builder: rocket::Rocket<rocket::Build>) -> rocket::Rocket<rocket::Build> {
    #[cfg(feature = "local-only")]
    {
        // Rocket's configure() replaces the figment, so merge into the current one.
        let figment = builder.figment().clone().merge(("address", "127.0.0.1"));
        builder.configure(figment)
    }
    #[cfg(not(feature = "local-only"))]
    {
        builder
    }
}

/// "image.png" if it exists, otherwise the first uploaded map.
fn initial_map() -> String {
    let default = String::from("image.png");
    let maps = Path::new("static/images/maps");
    if maps.join(&default).is_file() {
        return default;
    }
    std::fs::read_dir(maps)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| !name.starts_with('.'))
        .min()
        .unwrap_or(default)
}

#[rocket::main]
async fn main() -> Result<(), Box<rocket::Error>> {
    embeddings::unpack().await;
    map_cleanup().await.expect("Map cleanup failed");
    let (client_broadcast, _) = broadcast::channel::<String>(32);
    let mut loaded_maps = load_maps_state().await;
    normalize_token_paths(&mut loaded_maps);
    let maps: Maps = Mutex::new(loaded_maps);
    let active_map: ActiveMap = Mutex::new(initial_map());
    let active_movements: ActiveMovements = Mutex::new(HashMap::new());
    let movement_sequences: MovementSequences = Mutex::new(HashMap::new());
    let initiative_selection: InitiativeSelection = Mutex::new(None);
    let builder = rocket::build()
        .manage(maps)
        .manage(active_map)
        .manage(initiative_selection)
        .manage(active_movements)
        .manage(movement_sequences)
        .manage(client_broadcast)
        .mount("/", routes![index, gm, static_files, active_map, favicon])
        .mount(
            "/api",
            routes![
                get_tokens,
                server_time,
                start_movement,
                cancel_movement,
                update_token_positions,
                token_move_preview,
                modify_token,
                upload_token,
                token_register,
                token_library,
                library_token,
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
                select_map,
                upload_map,
                drawing_update,
                drawing,
                initiative,
                initiative_order_image,
                initiative_update,
                initiative_selection_update,
                map_selection
            ],
        )
        .mount(
            "/api/manage",
            routes![
                manage::overview,
                manage::clear,
                manage::delete_map,
                manage::add_player,
                manage::remove_player,
                manage::backup,
                manage::restore
            ],
        )
        .mount("/", FileServer::new(relative!("static"), Options::None)) // Serve static files
        .configure(rocket::Config::figment().merge(("port", 8001)))
        .configure(
            rocket::Config::figment().merge(rocket::figment::providers::Toml::file("Rocket.toml")),
        );
    let rocket = local_bind(builder)
        .ignite()
        .await
        .expect("Failed to ignite Rocket");
    let shutdown = rocket.shutdown();
    rocket::tokio::spawn(shutdown_signal(
        shutdown,
        rocket.state::<ClientBroadcast>().unwrap().clone(),
    ));
    rocket.launch().await?;
    Ok(())
}
