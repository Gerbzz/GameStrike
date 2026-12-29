// PWDS Strike Dark-Studio native WGSL backdrop shader.
// Pose channels are supplied by boot.rs; clean obsidian studio field with subtle warm accent.
struct Uniforms {
    viewport_time: vec4<f32>, // logical width/height, pixels per point, seconds
    assembly: vec4<f32>,    // frame, net, ignition, core
    energy: vec4<f32>,      // flash, particles, shockwave, emblem
    reveal: vec4<f32>,      // fly, content, foreground, reserved
    origin: vec4<f32>,
    reserved: vec4<f32>,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32> };
@vertex fn vs_main(@builtin(vertex_index) i: u32) -> VertexOut {
    let xy = array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
    var out: VertexOut;
    out.position = vec4(xy[i], 0.0, 1.0);
    out.uv = vec2((xy[i].x + 1.0) * 0.5, (1.0 - xy[i].y) * 0.5);
    return out;
}
fn hash(p: f32) -> f32 { return fract(sin(p * 127.1 + 311.7) * 43758.547); }

fn studio_backdrop(uv: vec2<f32>) -> vec3<f32> {
    let aspect = u.viewport_time.x / max(1.0, u.viewport_time.y);
    let centered = (uv - vec2(0.5, 0.48)) * vec2(aspect, 1.0);
    // Deep PWDS obsidian canvas (#111318) with subtle studio architectural lighting
    let base = vec3(0.067, 0.075, 0.094);
    let top_wash = exp(-length((uv - vec2(0.14, 0.08)) * vec2(1.4, 1.1)) * 2.4);
    let right_wash = exp(-length((uv - vec2(0.92, 0.85)) * vec2(1.2, 1.2)) * 2.8);
    let grid = uv * u.viewport_time.xy / 36.0;
    let cell = abs(fract(grid + 0.5) - 0.5);
    let dot_mask = (1.0 - smoothstep(0.025, 0.065, length(cell))) * 0.035 * u.assembly.y;
    let vignette = 1.0 - smoothstep(0.35, 1.15, length(centered));
    return base
        + vec3(0.11, 0.048, 0.012) * top_wash * (0.45 + 0.55 * u.assembly.y)
        + vec3(0.035, 0.045, 0.072) * right_wash * u.assembly.y
        + vec3(0.95, 0.55, 0.25) * dot_mask * vignette;
}

fn ignition(uv: vec2<f32>) -> vec3<f32> {
    let t = u.viewport_time.w;
    let aspect = u.viewport_time.x / max(1.0, u.viewport_time.y);
    let p = (uv - vec2(0.5, 0.43)) * vec2(aspect, 1.0);
    let radius = length(p);
    var color = vec3(0.0);
    let ignite = u.assembly.z;
    let core = u.assembly.w;
    let core_r = 0.02 + 0.07 * core;
    color += vec3(0.98, 0.45, 0.086) * exp(-radius * radius / (core_r * core_r)) * (ignite + core) * 1.4;
    color += vec3(1.0, 0.78, 0.45) * exp(-radius * radius / 0.00025) * ignite * 1.2;
    if (u.energy.y > 0.00001) {
        for (var i = 0u; i < 48u; i = i + 1u) {
            let seed = f32(i);
            let pull = smoothstep(0.0, 2.9, t * (0.75 + 0.45 * hash(seed + 2.0)));
            let r = mix(0.1 + hash(seed) * 0.85, 0.02 + 0.04 * hash(seed), pull);
            let a = hash(seed + 1.0) * 6.2831853 + t * (0.4 + hash(seed + 2.0)) * (1.0 + 2.0 * pull);
            let particle = vec2(cos(a), sin(a) * 0.7) * r;
            let distance = length(p - particle);
            color += vec3(0.98, 0.52, 0.16) * exp(-distance * distance / 0.000018) * u.energy.y * 0.65;
        }
    }
    let wave = exp(-pow((radius - max(0.0, t - 3.0) * 0.9) / 0.01, 2.0)) * u.energy.z;
    color += vec3(0.98, 0.56, 0.24) * wave;
    color += vec3(1.0, 0.82, 0.60) * u.energy.x * exp(-radius * 1.6);
    return color;
}

fn scene(uv: vec2<f32>) -> vec4<f32> {
    if (u.reveal.z > 0.5) {
        // Foreground overlay stays completely clear so no decorative pipes obscure UI content.
        return vec4(0.0);
    }
    let lit = max(u.assembly.y, u.assembly.z);
    var energy = vec3(0.0);
    if (u.assembly.z > 0.00001 || u.assembly.w > 0.00001 || u.energy.x > 0.00001 || u.energy.y > 0.00001 || u.energy.z > 0.00001) {
        energy = ignition(uv);
    }
    let back = studio_backdrop(uv) * smoothstep(0.15, 1.3, u.viewport_time.w) + energy;
    return vec4(back * max(lit, step(1.3, u.viewport_time.w)), 1.0);
}

@fragment fn fs_gamma(in: VertexOut) -> @location(0) vec4<f32> { return scene(in.uv); }
@fragment fn fs_linear(in: VertexOut) -> @location(0) vec4<f32> {
    let c = scene(in.uv);
    if (c.a <= 0.00001) { return vec4(0.0); }
    let straight = max(c.rgb / c.a, vec3(0.0));
    let low = straight / 12.92;
    let high = pow((straight + vec3(0.055)) / 1.055, vec3(2.4));
    return vec4(select(high, low, straight <= vec3(0.04045)) * c.a, c.a);
}
