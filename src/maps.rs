use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use uuid::Uuid;

use crate::fog::Fog;
use crate::settings;
use crate::tokens::Token;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub enum DrawMode {
    Brush,
    Erase,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Draw {
    pub color: [u32; 3],
    pub width: u32,
    pub points: Vec<[f32; 2]>,
    pub mode: DrawMode,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct MapState {
    pub tokens: Vec<Token>, // Stores token information
    pub token_size: u32,
    pub grid_active: bool,
    pub fog: Fog,
    pub fog_enabled: bool,
    pub draws: Vec<Draw>, // maybe a list would be better, but we will see how it performs with a vector first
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
                    hidden: false,
                    rotation: 0.0,
                    size: 1.0,
                },
                Token {
                    path: String::from("images/token/elvion_token.png"),
                    id: Uuid::new_v4(),
                    x: 0.0,
                    y: 0.1,
                    dead: false,
                    hidden: false,
                    rotation: 90.0,
                    size: 2.0,
                },
                Token {
                    path: String::from("images/token/scipio_token.png"),
                    id: Uuid::new_v4(),
                    x: 0.1,
                    y: 0.0,
                    dead: false,
                    hidden: false,
                    rotation: 360.0,
                    size: 0.5,
                },
                Token {
                    path: String::from("images/token/xylia_token.png"),
                    id: Uuid::new_v4(),
                    x: 0.1,
                    y: 0.1,
                    dead: false,
                    hidden: false,
                    rotation: 270.0,
                    size: 1.5,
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
                    draws: Vec::new(),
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
}
