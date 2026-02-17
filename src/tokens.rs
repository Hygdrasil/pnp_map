use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Token {
    pub path: String,
    pub id: Uuid,
    pub x: f32, // X position
    pub y: f32, // Y position
    pub dead: bool,
    pub hidden: bool,
    pub rotation: f32, // Rotation in degrees
    pub size: f32,     // size relative to grid size
}

#[derive(Serialize, Deserialize, Copy, Clone, Debug, PartialEq)]
pub enum Modification {
    ToggleDead,
    ToggleHidden,
    IncreaseSize,
    DecreaseSize,
    RotateCW,
    RotateCCW,
    Remove,
}

impl Token {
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
            Modification::IncreaseSize => {
                self.size += 0.1;
            }
            Modification::DecreaseSize => {
                self.size = (self.size - 0.25).max(0.25);
            }
            Modification::RotateCW => {
                self.rotation = (self.rotation + 45.0) % 360.0;
            }
            Modification::RotateCCW => {
                self.rotation = (self.rotation - 45.0 + 360.0) % 360.0;
            }
            Modification::Remove => {
                // No action needed here, the token will be removed in the map state
            }
        }
    }
}
