//! PWDS Strike Dark-Studio vector painter for the native desktop shell.
//! Uses shared obsidian/slate/Strike-orange tokens with directional offset shadows
//! and crisp 1px borders — zero neon glow halos or decorative costume rivets.
use super::mesh_geometry::{clean_polygon, triangles};
use super::{
    boot::BootPose,
    geometry::{Geometry, chamfer},
};
use eframe::egui::{
    self, Color32, Mesh, Painter, Pos2, Rect, Shape, Stroke, TextureId, pos2, vec2,
};

pub(super) const CANVAS: Color32 = Color32::from_rgb(17, 19, 24);
pub(super) const PANEL: Color32 = Color32::from_rgb(24, 27, 34);
pub(super) const SURFACE: Color32 = Color32::from_rgb(33, 38, 50);
pub(super) const INSET: Color32 = Color32::from_rgb(20, 23, 31);
pub(super) const BORDER: Color32 = Color32::from_rgb(38, 44, 57);
pub(super) const BORDER_STRONG: Color32 = Color32::from_rgb(54, 62, 80);
pub(super) const AMBER: Color32 = Color32::from_rgb(249, 115, 22);
pub(super) const AMBER_DEEP: Color32 = Color32::from_rgb(234, 88, 12);
pub(super) const AMBER_BORDER: Color32 = Color32::from_rgb(148, 78, 28);
pub(super) const LIGHT: Color32 = Color32::from_rgb(251, 146, 60);
pub(super) const TEXT: Color32 = Color32::from_rgb(243, 245, 248);
pub(super) const MUTED: Color32 = Color32::from_rgb(158, 168, 190);

pub(super) fn faded(p: &Painter, opacity: f32) -> Painter {
    let mut painter = p.clone();
    painter.multiply_opacity(opacity);
    painter
}

fn mix(a: Color32, b: Color32, t: f32) -> Color32 {
    let a = a.to_array();
    let b = b.to_array();
    let c: [u8; 4] = std::array::from_fn(|i| {
        (a[i] as f32 + (b[i] as f32 - a[i] as f32) * t.clamp(0.0, 1.0)) as u8
    });
    Color32::from_rgba_premultiplied(c[0], c[1], c[2], c[3])
}

pub(super) fn polygon(p: &Painter, points: &[Pos2], top: Color32, bottom: Color32) {
    let cleaned = clean_polygon(points);
    let points = cleaned.as_slice();
    if points.len() < 3 {
        return;
    }
    let min_y = points.iter().map(|v| v.y).fold(f32::INFINITY, f32::min);
    let max_y = points.iter().map(|v| v.y).fold(f32::NEG_INFINITY, f32::max);
    let mut mesh = Mesh::default();
    for v in points {
        mesh.colored_vertex(
            *v,
            mix(top, bottom, (v.y - min_y) / (max_y - min_y).max(0.001)),
        );
    }
    for [a, b, c] in triangles(points) {
        mesh.add_triangle(a as u32, b as u32, c as u32);
    }
    p.add(Shape::mesh(mesh));
}

fn inset(points: &[Pos2], amount: f32) -> Vec<Pos2> {
    (0..points.len())
        .map(|i| {
            let prev = points[(i + points.len() - 1) % points.len()];
            let v = points[i];
            let next = points[(i + 1) % points.len()];
            let a = (v - prev).normalized();
            let b = (next - v).normalized();
            let na = vec2(-a.y, a.x);
            let nb = vec2(-b.y, b.x);
            let sum = na + nb;
            v + sum * (amount / (1.0 + na.dot(nb)).max(0.15))
        })
        .collect()
}

pub(super) fn plate(p: &Painter, points: &[Pos2], bevel: f32, face: Color32, lit: bool) {
    let cleaned = clean_polygon(points);
    let points = cleaned.as_slice();
    if points.len() < 3 {
        return;
    }
    // Subtle directional offset shadow (zero neon halo).
    let shadow: Vec<_> = points
        .iter()
        .map(|v| *v + vec2(0.0, (bevel * 1.1).clamp(2.0, 8.0)))
        .collect();
    polygon(
        p,
        &shadow,
        Color32::from_black_alpha(72),
        Color32::from_black_alpha(115),
    );
    let inner = inset(points, (bevel * 0.45).clamp(1.0, 3.0));
    polygon(p, points, mix(face, SURFACE, 0.25), face);
    polygon(p, &inner, mix(face, SURFACE, 0.08), face);
    p.add(Shape::closed_line(
        points.to_vec(),
        Stroke::new(
            if lit { 1.4 } else { 1.0 },
            if lit { AMBER } else { BORDER_STRONG },
        ),
    ));
}

/// Active cartridge uses a crisp Strike-orange collar and directional elevation shadow.
pub(super) fn cartridge(p: &Painter, rect: Rect, cut: f32, u: f32, selected: bool) {
    if !selected {
        plate(
            p,
            &chamfer(rect, [cut; 4]),
            (2.5 * u).max(1.0),
            PANEL,
            false,
        );
        return;
    }
    let outer = chamfer(rect.expand(2.0 * u), [cut * 1.15; 4]);
    let shadow: Vec<_> = outer
        .iter()
        .map(|v| *v + vec2(0.0, (6.0 * u).max(3.0)))
        .collect();
    polygon(
        p,
        &shadow,
        Color32::from_black_alpha(90),
        Color32::from_black_alpha(150),
    );
    polygon(p, &outer, LIGHT, AMBER_DEEP);
    let inner = chamfer(rect.shrink(1.0 * u), [cut * 0.9; 4]);
    polygon(p, &inner, SURFACE, PANEL);
    p.add(Shape::closed_line(
        outer,
        Stroke::new((1.75 * u).max(1.2), LIGHT),
    ));
}

pub(super) fn display_title(p: &Painter, rect: Rect, title: &str, u: f32) {
    let make_job = |scale: f32| {
        let mut job = egui::text::LayoutJob::default();
        job.append(
            title,
            0.0,
            egui::TextFormat {
                font_id: super::fonts::display(36.0 * scale),
                extra_letter_spacing: 3.0 * scale,
                color: TEXT,
                ..Default::default()
            },
        );
        job
    };
    let mut galley = p.layout_job(make_job(u));
    if galley.size().x > rect.width() {
        galley = p.layout_job(make_job(u * rect.width() / galley.size().x));
    }
    let at = rect.left_center() - vec2(0.0, galley.size().y * 0.5);
    p.galley_with_override_text_color(at, galley, TEXT);
}

pub(super) fn slab(p: &Painter, rect: Rect, cut: f32, selected: bool, focus: bool) {
    let points = chamfer(rect, [cut * 0.45, cut * 0.45, cut * 0.45, cut * 0.45]);
    if selected {
        polygon(p, &points, LIGHT, AMBER);
        p.add(Shape::closed_line(points, Stroke::new(1.2, LIGHT)));
    } else {
        polygon(p, &points, SURFACE, PANEL);
        p.add(Shape::closed_line(
            points,
            Stroke::new(1.0, if focus { AMBER } else { BORDER_STRONG }),
        ));
    }
    if focus {
        p.add(Shape::closed_line(
            chamfer(rect.expand(1.5), [cut * 0.5; 4]),
            Stroke::new(1.75, LIGHT),
        ));
    }
}

pub(super) fn slab_disabled(p: &Painter, rect: Rect, cut: f32, selected: bool, focus: bool) {
    let points = chamfer(rect, [cut * 0.45, cut * 0.45, cut * 0.45, cut * 0.45]);
    let fill = if selected { SURFACE } else { INSET };
    let border = if focus {
        AMBER
    } else if selected {
        AMBER_BORDER
    } else {
        BORDER
    };
    polygon(p, &points, fill, fill);
    p.add(Shape::closed_line(points, Stroke::new(1.0, border)));
}

pub(super) fn frame(p: &Painter, g: &Geometry, pose: BootPose) {
    if pose.frame <= 0.0 {
        return;
    }
    let u = g.scale;
    let f = g.frame;
    let c = 18.0 * u;
    let top = g.header.top() + g.header.height() * 0.15;
    let outer = chamfer(Rect::from_min_max(pos2(f.left(), top), f.max), [c, c, c, c]);
    let zoom = 0.92 + 0.08 * pose.frame;
    let p = p.with_clip_rect(g.viewport);
    let assembled: Vec<_> = outer
        .iter()
        .map(|v| f.center() + (*v - f.center()) * zoom)
        .collect();
    plate(&p, &assembled, 3.0 * u, PANEL, false);
    if pose.frame < 0.45 {
        return;
    }
    let side = g.sidebar.expand2(vec2(8.0, 10.0) * u);
    polygon(&p, &chamfer(side, [10.0 * u; 4]), PANEL, INSET);
    p.add(Shape::closed_line(
        chamfer(side, [10.0 * u; 4]),
        Stroke::new(1.0, BORDER),
    ));
    let well = g.library.expand(5.0 * u);
    polygon(&p, &chamfer(well, [10.0 * u; 4]), CANVAS, CANVAS);
    p.add(Shape::closed_line(
        chamfer(well, [10.0 * u; 4]),
        Stroke::new(1.0, BORDER),
    ));
    let header_bar = Rect::from_min_max(
        pos2(g.emblem.right() + 10.0 * u, g.header.top() - 4.0 * u),
        pos2(f.right() - 26.0 * u, g.header.bottom() + 4.0 * u),
    );
    if header_bar.is_positive() {
        polygon(&p, &chamfer(header_bar, [8.0 * u; 4]), INSET, INSET);
        p.add(Shape::closed_line(
            chamfer(header_bar, [8.0 * u; 4]),
            Stroke::new(1.0, BORDER),
        ));
        p.line_segment(
            [
                pos2(header_bar.left() + 10.0 * u, header_bar.bottom()),
                pos2(header_bar.left() + 110.0 * u, header_bar.bottom()),
            ],
            Stroke::new((2.0 * u).max(1.5), AMBER),
        );
    }
    let b = g.bottom;
    let footer_bar = Rect::from_min_max(
        pos2(b.left() - 16.0 * u, b.top() + 2.0 * u),
        pos2(b.right() + 8.0 * u, b.bottom() - 2.0 * u),
    );
    if footer_bar.is_positive() {
        polygon(&p, &chamfer(footer_bar, [8.0 * u; 4]), INSET, INSET);
        p.add(Shape::closed_line(
            chamfer(footer_bar, [8.0 * u; 4]),
            Stroke::new(1.0, BORDER),
        ));
    }
}

pub(super) fn emblem(p: &Painter, g: &Geometry, pose: BootPose, logo: TextureId) {
    if pose.emblem <= 0.001 {
        return;
    }
    let seat = g.emblem.center();
    let start = pos2(
        g.viewport.center().x,
        g.viewport.top() + g.viewport.height() * 0.43,
    );
    let at = start + (seat - start) * pose.fly;
    let start_r = g.viewport.height().min(g.viewport.width()) * 0.13;
    let radius = (start_r + (g.emblem.width() * 0.42 - start_r) * pose.fly) * pose.emblem;
    let housing = Rect::from_center_size(at, vec2(radius * 2.1, radius * 1.65));
    let pts = chamfer(housing, [radius * 0.28; 4]);
    plate(p, &pts, (2.5 * g.scale).max(1.0), SURFACE, true);
    image(
        p,
        Rect::from_center_size(at, vec2(radius * 1.45, radius * 0.625)),
        0.0,
        logo,
        Rect::from_min_max(Pos2::ZERO, pos2(1.0, 1.0)),
        Color32::WHITE.gamma_multiply(pose.emblem),
    );
}

pub(super) fn image(
    p: &Painter,
    rect: Rect,
    cut: f32,
    texture: TextureId,
    uv: Rect,
    tint: Color32,
) {
    let points = chamfer(rect, [cut; 4]);
    let mut mesh = Mesh::with_texture(texture);
    mesh.vertices.push(egui::epaint::Vertex {
        pos: rect.center(),
        uv: uv.center(),
        color: tint,
    });
    for v in points.iter() {
        let factor = (*v - rect.min) / rect.size();
        mesh.vertices.push(egui::epaint::Vertex {
            pos: *v,
            uv: pos2(
                uv.left() + factor.x * uv.width(),
                uv.top() + factor.y * uv.height(),
            ),
            color: tint,
        });
    }
    for i in 0..8 {
        mesh.add_triangle(0, i + 1, (i + 1) % 8 + 1);
    }
    p.add(Shape::mesh(mesh));
}
