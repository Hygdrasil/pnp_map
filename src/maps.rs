use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use uuid::Uuid;

use crate::fog::Fog;
use crate::settings;
use crate::tokens::Token;

#[derive(Serialize, Deserialize)]
pub struct Draw {
    pub color: [u32; 3],
    pub size: u32,
    pub points: Vec<(f32, f32)>,
}

#[derive(Serialize, Deserialize)]
pub struct MapState {
    pub tokens: Vec<Token>, // Stores token information
    pub token_size: u32,
    pub grid_active: bool,
    pub fog: Fog,
    pub fog_enabled: bool,
}

#[derive(Serialize, Deserialize)]
pub struct UnsyncedMaps(HashMap<String, MapState>);

impl UnsyncedMaps {
    pub fn new() -> Self {
        UnsyncedMaps(HashMap::new())
    }

    pub fn inner(&self) -> &HashMap<String, MapState> {
        &self.0
    }

    pub fn from(maps: HashMap<String, MapState>) -> Self {
        UnsyncedMaps(maps)
    }

    pub fn insert_if_missing(&mut self, map_name: &str) {
        let maps = &mut self.0;
        if !maps.contains_key(map_name) {
            let tokens = vec![
                Token {
                    path: String::from("images/token/arcadia_token.png"),
                    id: Uuid::new_v4(),
                    x: 0.0,
                    y: 0.0,
                    dead: false,
                    hidden: false,
                },
                Token {
                    path: String::from("images/token/elvion_token.png"),
                    id: Uuid::new_v4(),
                    x: 0.0,
                    y: 0.1,
                    dead: false,
                    hidden: false,
                },
                Token {
                    path: String::from("images/token/scipio_token.png"),
                    id: Uuid::new_v4(),
                    x: 0.1,
                    y: 0.0,
                    dead: false,
                    hidden: false,
                },
                Token {
                    path: String::from("images/token/xylia_token.png"),
                    id: Uuid::new_v4(),
                    x: 0.1,
                    y: 0.1,
                    dead: false,
                    hidden: false,
                },
            ];
            maps.insert(
                map_name.to_string(),
                MapState {
                    tokens,
                    token_size: 50,
                    grid_active: true,
                    fog: Fog::from_background(map_name, settings::FOG_RESOLUTION_REDUCTION, 200),
                    fog_enabled: true,
                },
            );
        }
    }

    pub async fn access<F, R>(&mut self, active_map_name: &str, f: F) -> R
    where
        F: FnOnce(&MapState) -> R,
    {
        self.insert_if_missing(active_map_name);
        f(self
            .0
            .get(active_map_name)
            .expect("MapState should have been inserted"))
    }

    pub async fn access_mut<F, R>(&mut self, active_map_name: &str, f: F) -> R
    where
        F: FnOnce(&mut MapState) -> R,
    {
        self.insert_if_missing(active_map_name);
        f(self
            .0
            .get_mut(active_map_name)
            .expect("MapState should have been inserted"))
    }

    pub async fn get_map_state_mut(&mut self, active_map_name: &str) -> &mut MapState {
        self.insert_if_missing(active_map_name);
        self.0
            .get_mut(active_map_name)
            .expect("MapState should have been inserted")
    }
}
