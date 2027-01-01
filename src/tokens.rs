use serde::{Deserialize, Serialize};
#[cfg(test)]
use ts_rs::TS;
use uuid::Uuid;

#[derive(Serialize, Deserialize, Clone, Debug)]
#[cfg_attr(test, derive(TS))]
#[cfg_attr(test, ts(export))]
pub struct Token {
    pub path: String,
    pub id: Uuid,
    pub x: f32, // X position
    pub y: f32, // Y position
    pub hidden: bool,
    pub rotation: f32, // Rotation in degrees
    pub size: f32,     // size relative to grid size
    pub stats: Stats,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[cfg_attr(test, derive(TS))]
#[cfg_attr(test, ts(export))]
pub struct Stats {
    #[serde(default)]
    pub max_hp: u32,
    #[serde(default)]
    pub hp: u32,
}

#[derive(Serialize, Deserialize, Copy, Clone, Debug, PartialEq)]
#[cfg_attr(test, derive(TS))]
#[cfg_attr(test, ts(export))]
pub enum Modification {
    ToggleDead,
    ToggleHidden,
    IncreaseSize,
    DecreaseSize,
    RotateCW,
    RotateCCW,
    Remove,
}

impl Stats {
    pub fn new() -> Self {
        Stats { max_hp: 0, hp: 0 }
    }

    pub fn is_dead(&self) -> bool {
        self.hp == 0 && self.max_hp > 0
    }

    /// Kill a living token, or bring a dead one back with one hit point.
    pub fn toggle_dead(&mut self) {
        if self.is_dead() {
            self.hp = 1;
        } else {
            self.hp = 0;
            self.max_hp = self.max_hp.max(1);
        }
    }

    pub fn update(&mut self, stats: &InitiativeUpdate) -> Option<Self> {
        let mut changed = false;
        if let Some(max_hp) = stats.max_hp {
            self.max_hp = max_hp;
            self.hp = max_hp;
            changed = true;
        } else if let Some(hp) = stats.hp {
            self.hp = hp;
            changed = true;
        }
        if changed { Some(self.clone()) } else { None }
    }
}

impl Token {
    pub fn matching_id(&self, other: &Self) -> bool {
        self.id == other.id
    }

    pub fn apply_modification(&mut self, modification: &Modification) {
        match modification {
            Modification::ToggleDead => {
                self.stats.toggle_dead();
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

#[derive(Serialize, Deserialize, Clone, Debug)]
#[cfg_attr(test, derive(TS))]
#[cfg_attr(test, ts(export))]
pub struct Initiative {
    pub token_id: Uuid,
    pub initiative: u8,
}

#[derive(Deserialize, Clone, Debug)]
#[cfg_attr(test, derive(TS))]
#[cfg_attr(test, ts(export))]
pub struct InitiativeUpdate {
    pub token_id: Uuid,
    pub initiative: Option<u8>,
    pub max_hp: Option<u32>,
    pub hp: Option<u32>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[cfg_attr(test, derive(TS))]
#[cfg_attr(test, ts(export))]
pub struct InitiativeOrder(Vec<Initiative>);

impl InitiativeOrder {
    pub fn new() -> Self {
        InitiativeOrder(Vec::new())
    }

    pub fn as_slice(&self) -> &[Initiative] {
        &self.0
    }

    pub fn insert(&mut self, token_id: Uuid) {
        if !self.0.iter().any(|entry| entry.token_id == token_id) {
            self.0.push(Initiative {
                token_id,
                initiative: 0,
            });

            self.sort();
        }
    }

    fn sort(&mut self) {
        self.0.sort_by(|a, b| b.initiative.cmp(&a.initiative));
    }

    pub fn update(&mut self, update: &InitiativeUpdate) {
        if let Some(existing) = self
            .0
            .iter_mut()
            .find(|entry| entry.token_id == update.token_id)
        {
            if let Some(initiative) = update.initiative {
                existing.initiative = initiative;
            }
        } else {
            self.0.push(Initiative {
                token_id: update.token_id,
                initiative: update.initiative.unwrap_or(0),
            });
        }
        self.sort();
    }

    pub fn remove(&mut self, token_id: Uuid) {
        self.0.retain(|initiative| initiative.token_id != token_id);
    }
}

#[cfg(test)]
mod dead_tests {
    use super::*;

    #[test]
    fn toggling_dead_twice_revives_with_one_hit_point() {
        let mut stats = Stats { max_hp: 12, hp: 7 };
        stats.toggle_dead();
        assert!(stats.is_dead());
        stats.toggle_dead();
        assert_eq!((stats.hp, stats.max_hp), (1, 12));
    }

    #[test]
    fn a_token_without_hit_points_can_die_and_revive() {
        let mut stats = Stats::new();
        stats.toggle_dead();
        assert!(stats.is_dead());
        stats.toggle_dead();
        assert_eq!((stats.hp, stats.max_hp), (1, 1));
    }
}
