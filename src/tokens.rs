use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Token {
    pub path: String,
    pub id: Uuid,
    pub x: f32, // X position
    pub y: f32, // Y position
    pub dead: bool,
    pub hidden: bool
}

pub enum Modification {
    ToggleDead,
    ToggleHidden,
}

impl Token {
    pub fn update_position(&mut self, other: &Self) {
        self.x = other.x;
        self.y = other.y;
    }

    pub fn matching_id(&self, other: &Self) -> bool {
        self.id == other.id
    }

    pub fn apply_modification(&mut self, modification: &Modification) {
        match modification {
            Modification::ToggleDead => {
                self.dead = !self.dead;
            }
            Modification::ToggleHidden => {
                self.hidden = !self.hidden;
            }
        }
    }
}
