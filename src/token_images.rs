use image::imageops::{self, FilterType};
use image::{Rgba, RgbaImage};
use rocket::http::Status;
use std::collections::HashSet;
use std::path::{Component, Path};

pub fn create_initiative_order_image(
    ordered_tokens: &[String],
    background_color: Rgba<u8>,
    width: u32,
    height: u32,
) -> Result<RgbaImage, image::ImageError> {
    let mut output = RgbaImage::from_pixel(width, height, background_color);

    let mut seen_paths = HashSet::new();
    let mut token_images = Vec::new();
    let max_token_height = height.saturating_sub(48).max(1);

    for token in ordered_tokens {
        let relative_path = Path::new(token.trim_start_matches('/'));
        if relative_path.strip_prefix("images/token").is_err()
            || relative_path
                .components()
                .any(|component| matches!(component, Component::ParentDir | Component::RootDir))
        {
            continue;
        }
        if !seen_paths.insert(token.as_str()) {
            continue;
        }

        let token_path = Path::new("static").join(relative_path);
        let source = image::open(token_path)?.into_rgba8();
        let scale = (max_token_height as f64 / source.width() as f64)
            .min(max_token_height as f64 / source.height() as f64);
        let token_width = ((source.width() as f64 * scale).round() as u32).max(1);
        let token_height = ((source.height() as f64 * scale).round() as u32).max(1);
        token_images.push((source, token_width, token_height));
    }

    if token_images.is_empty() {
        return Ok(output);
    }

    let width_sum: u64 = token_images
        .iter()
        .map(|(_, width, _)| u64::from(*width))
        .sum();
    let count = token_images.len() as u64;
    const MIN_GAP: u64 = 24;
    let requested_gaps = MIN_GAP * (count + 1);
    let horizontal_scale = if width_sum + requested_gaps > u64::from(width) {
        let available_width = u64::from(width).saturating_sub(requested_gaps);
        available_width as f64 / width_sum as f64
    } else {
        1.0
    };

    let mut resized_tokens = Vec::with_capacity(token_images.len());
    let mut total_width = 0u64;
    for (source, token_width, token_height) in token_images {
        let scaled_width = ((token_width as f64 * horizontal_scale).round() as u32).max(1);
        let scaled_height = ((token_height as f64 * horizontal_scale).round() as u32).max(1);
        total_width += u64::from(scaled_width);
        let resized = imageops::resize(&source, scaled_width, scaled_height, FilterType::Lanczos3);
        resized_tokens.push(resized);
    }

    let gap = (f64::from(width) - total_width as f64) / (resized_tokens.len() as f64 + 1.0);
    let mut preceding_width = 0u64;
    for (index, token) in resized_tokens.iter().enumerate() {
        let x = (gap * (index as f64 + 1.0) + preceding_width as f64).round() as i64;
        let y = (height.saturating_sub(token.height()) / 2) as i64;
        imageops::overlay(&mut output, token, x, y);
        preceding_width += u64::from(token.width());
    }

    Ok(output)
}

/// Validate a token image URL and return its normalized relative path.
pub fn validate_token_image_path(token_path: &str) -> Result<String, Status> {
    let source_path = Path::new(token_path.trim_start_matches('/'));
    let token_root = Path::new("images/token");
    let relative_path = source_path
        .strip_prefix(token_root)
        .map_err(|_| Status::BadRequest)?;

    if relative_path
        .components()
        .any(|component| matches!(component, Component::ParentDir | Component::RootDir))
    {
        return Err(Status::BadRequest);
    }

    if !Path::new("static").join(source_path).is_file() {
        return Err(Status::NotFound);
    }

    source_path
        .to_str()
        .map(str::to_string)
        .ok_or(Status::InternalServerError)
}
