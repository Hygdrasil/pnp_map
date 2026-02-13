use std::collections::HashMap;
use rocket::tokio::{fs, sync::Mutex};
use crate::maps::{MapState, UnsyncedMaps};

pub async fn load_maps_state() -> UnsyncedMaps {
    fs::read_to_string("maps_state.json")
        .await
        .map_err(|_| Err(()))
        .and_then(|data| serde_json::from_str::<HashMap<String, MapState>>(&data).map_err(|_|Err(())))
        .map(|hm| UnsyncedMaps::from(hm))
        .unwrap_or_else(|_:Result<UnsyncedMaps, ()>| UnsyncedMaps::new())
}

pub async fn store_maps_state(maps: &Mutex<UnsyncedMaps>) -> Result<(), ()> {
    // store to json file
    let serialized = serde_json::to_string(&maps.lock().await.inner())
        .map_err(|_| ())?;
    fs::write("maps_state.json", serialized)
        .await
        .map_err(|_| ())?;
    Ok(())
}
