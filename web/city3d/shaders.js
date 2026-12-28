/*
==================================================
VILLE 3D : SHADERS (WebGL 2)
Rendu en lumière réelle (HDR), puis composition : occlusion, halos, flou
« maquette », contraste. uNight va de 0 (jour) à 1 (nuit).
==================================================
*/

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DShadow;
`;

const NOISE = `
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { return noise(p) * 0.55 + noise(p * 2.1 + 7.3) * 0.28 + noise(p * 4.3 + 2.1) * 0.17; }
`;

const SKY = `
uniform float uNight;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
vec3 sky(vec3 d) {
    float up = clamp(d.z, 0.0, 1.0);
    float dusk = 4.0 * uNight * (1.0 - uNight);
    vec3 horizon = mix(vec3(0.78, 0.92, 0.98), vec3(0.04, 0.06, 0.14), uNight);
    vec3 zenith = mix(vec3(0.16, 0.42, 0.82), vec3(0.008, 0.014, 0.05), uNight);
    horizon = mix(horizon, vec3(1.25, 0.52, 0.26), dusk * 0.9);
    zenith = mix(zenith, vec3(0.2, 0.16, 0.42), dusk * 0.6);
    vec3 c = mix(horizon, zenith, pow(up, 0.55));
    float s = max(dot(d, uSunDir), 0.0);
    return c + uSunCol * (pow(s, 900.0) * 5.0 + pow(s, 12.0) * 0.06);
}
`;

const LIGHT = `
uniform sampler2DShadow uShadow;
uniform mat4 uShadowMat;
uniform sampler2D uLamps;
uniform vec4 uArea; // xy : coin de la carte des lumières, zw : 1 / taille
uniform float uTime;
uniform vec3 uEye;
uniform vec4 uFlash; // feu d'artifice : couleur et force
uniform vec4 uCars[8]; // position et direction des phares
float shadow(vec3 p, vec3 n) {
    vec4 q = uShadowMat * vec4(p + n * 0.03, 1.0);
    vec3 c = q.xyz * 0.5 + 0.5;
    if (c.x < 0.0 || c.y < 0.0 || c.x > 1.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
    vec2 px = 1.0 / vec2(textureSize(uShadow, 0));
    float a = hash21(gl_FragCoord.xy) * 6.283;
    mat2 r = mat2(cos(a), sin(a), -sin(a), cos(a));
    float sum = 0.0;
    for (int i = 0; i < 9; i++) {
        float k = sqrt((float(i) + 0.5) / 9.0) * 2.2, t = float(i) * 2.4;
        sum += texture(uShadow, vec3(c.xy + r * vec2(cos(t), sin(t)) * k * px, c.z - 0.0012));
    }
    return sum / 9.0;
}
float cloudShade(vec2 p) { return 1.0 - 0.3 * smoothstep(0.52, 0.72, fbm(p * 0.09 + uTime * 0.012)) * (1.0 - uNight); }
vec3 lamps(vec3 p) {
    vec3 c = texture(uLamps, (p.xy - uArea.xy) * uArea.zw).rgb;
    return c * c * exp(-max(p.z - 0.35, 0.0) * 1.7) * 2.1 * uNight;
}
vec3 headlights(vec3 p, vec3 n) {
    vec3 sum = vec3(0);
    if (uNight < 0.02) return sum;
    for (int i = 0; i < 8; i++) {
        vec2 d = p.xy - uCars[i].xy;
        float l = length(d);
        float cone = smoothstep(0.86, 0.99, dot(d / max(l, 1e-3), uCars[i].zw));
        sum += vec3(1.0, 0.86, 0.6) * cone * exp(-l * 1.3) * smoothstep(0.7, 0.0, p.z);
    }
    return sum * 2.2 * uNight;
}
`;

const sceneVS =
    HEAD +
    `
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in uint aMat;
layout(location = 3) in vec4 aColor;
layout(location = 4) in vec4 iPlace; // position, échelle
layout(location = 5) in vec4 iTurn; // cap, roulis, battement, échelle z
layout(location = 6) in vec4 iTint;
uniform mat4 uView;
uniform float uTime;
uniform vec3 uGrow; // centre de la ville et avancée de l'apparition
out vec3 vPos;
out vec3 vNormal;
out vec4 vColor;
out vec3 vTint;
flat out uint vMat;
void main() {
    vec3 p = aPos, n = aNormal / 127.0;
    p.z += iTurn.z * abs(p.y);
    p.z *= iTurn.w;
    p *= iPlace.w;
    float cr = cos(iTurn.y), sr = sin(iTurn.y), c = cos(iTurn.x), s = sin(iTurn.x);
    mat3 roll = mat3(1, 0, 0, 0, cr, sr, 0, -sr, cr);
    mat3 yaw = mat3(c, s, 0, -s, c, 0, 0, 0, 1);
    p = yaw * (roll * p) + iPlace.xyz;
    n = yaw * (roll * n);
    if (aMat == 2u) p.xy += vec2(sin(uTime * 1.3 + p.x * 2.0 + p.y), cos(uTime * 1.1 + p.y * 2.3)) * 0.012 * smoothstep(0.1, 0.9, p.z);
    if (uGrow.z < 1.0 && p.z > 0.0) {
        float t = clamp(uGrow.z * 2.2 - length(p.xy - uGrow.xy) * 0.075, 0.0, 1.0);
        float e = 1.0 - pow(1.0 - t, 3.0);
        p.z *= e + sin(t * 3.1416) * 0.12;
    }
    vPos = p; vNormal = n; vColor = aColor; vMat = aMat; vTint = iTint.rgb;
    gl_Position = uView * vec4(p, 1.0);
}`;

const shadowFS = HEAD + `void main() {}`;

const sceneFS =
    HEAD +
    NOISE +
    SKY +
    LIGHT +
    `
in vec3 vPos;
in vec3 vNormal;
in vec4 vColor;
in vec3 vTint;
flat in uint vMat;
uniform float uCut; // hauteur construite du chantier
uniform float uGhost;
uniform float uSnow;
uniform vec4 uPeek; // promeneur à ne pas cacher, puis 1 s'il y en a un
out vec4 outColor;
void main() {
    if (uPeek.w > 0.5 && vPos.z > 0.2) {
        vec3 d = uPeek.xyz - uEye;
        float t = dot(vPos - uEye, d) / dot(d, d); // 0 : la vue, 1 : le promeneur
        float away = distance(vPos, uEye + d * t) / max(t, 0.05);
        float grain = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453);
        if (t < 0.34 || (t < 0.97 && away < 0.5 + grain * 0.16)) discard;
    }
    if (uGhost > 0.5) {
        if (vPos.z < uCut) discard;
        vec3 v = normalize(uEye - vPos);
        float rim = pow(1.0 - abs(dot(v, normalize(vNormal))), 2.0);
        float scan = 0.6 + 0.4 * sin(vPos.z * 38.0 - uTime * 2.0);
        outColor = vec4(mix(vec3(0.35, 0.72, 1.0), vec3(0.9), 0.25 * (1.0 - uNight)) * (0.75 + rim), (0.035 + rim * 0.12) * scan);
        return;
    }
    if (vPos.z > uCut) discard;
    vec3 n = normalize(vNormal), v = normalize(uEye - vPos);
    vec3 base = pow(vColor.rgb, vec3(2.2));
    float rnd = vColor.a, gloss = 0.0, metal = 0.0, soft = 0.0;
    vec3 glow = vec3(0);
    uint m = vMat;
    if (m == 12u) { base = pow(vTint, vec3(2.2)); gloss = 0.35; }
    else if (m == 0u) base *= 0.94 + 0.1 * noise(vPos.xy * 9.0 + vPos.z * 7.0);
    else if (m == 2u) { base *= 0.72 + 0.4 * smoothstep(-0.6, 0.9, n.z) + 0.16 * (rnd - 0.5); soft = 0.6; }
    else if (m == 3u) {
        float g = fbm(vPos.xy * 1.6), fine = noise(vPos.xy * 38.0);
        base *= 0.8 + 0.34 * g + 0.16 * fine;
        base = mix(base, base * vec3(1.12, 1.03, 0.8), smoothstep(0.5, 0.8, fbm(vPos.xy * 0.7 + 9.0)));
        soft = 0.25;
    }
    else if (m == 4u) base *= 0.9 + 0.1 * noise(vPos.xy * 30.0) + 0.07 * sin(vPos.x * 9.0 + 5.0 * noise(vPos.xy * 1.5));
    else if (m == 5u) base *= 0.82 + 0.16 * noise(vPos.xy * 55.0) + 0.14 * fbm(vPos.xy * 1.3);
    else if (m == 9u) {
        float up = length(n.xy) > 0.01 ? vPos.z * 17.0 : 0.0;
        float side = dot(vPos.xy, normalize(vec2(-n.y, n.x) + 1e-4)) * 15.0 + step(1.0, mod(up, 2.0)) * 0.5;
        base *= (0.74 + 0.3 * smoothstep(0.0, 0.5, fract(up))) * (0.9 + 0.2 * hash21(floor(vec2(side, up))));
    }
    else if (m == 10u) {
        vec2 q = vPos.xy * 5.0, f = abs(fract(q) - 0.5);
        base *= (0.93 + 0.1 * hash21(floor(q))) * (1.0 - 0.13 * smoothstep(0.455, 0.49, max(f.x, f.y)));
    }
    else if (m == 6u) { gloss = 0.75; metal = 0.65; }
    else if (m == 8u) {
        n = normalize(n + vec3(noise(vPos.xy * 14.0 + uTime) - 0.5, noise(vPos.yx * 14.0 - uTime) - 0.5, 0) * 0.35);
        gloss = 1.0; glow = base * 0.1 * uNight;
    }
    else if (m == 1u) {
        gloss = 1.0; base *= 0.4;
        float on = step(rnd, 0.56) * smoothstep(0.35 + rnd * 0.8, 0.4 + rnd * 0.8, uNight);
        glow = mix(vec3(1.0, 0.4, 0.1), vec3(1.0, 0.62, 0.28), fract(rnd * 13.0)) * on * (0.55 + 0.8 * fract(rnd * 31.0));
    }
    else if (m == 7u) glow = base * (0.12 + 3.2 * uNight);
    else if (m == 11u) glow = base * (0.4 + 7.0 * step(0.5, fract(uTime * 0.55)));
    else if (m == 13u) glow = base * mix(0.45, 1.5, uNight);
    else if (m == 14u) soft = 1.0;

    // Neige sur tout ce qui regarde le ciel, fondue par plaques sur les routes et le sable
    if (uSnow > 0.0 && m != 1u && m != 7u && m != 8u && m != 11u && m != 12u && m != 13u && m != 14u) {
        float patchy = fbm(vPos.xy * 1.1 + 4.0);
        float hold = 0.85;
        if (m == 9u || m == 6u) hold = 0.8 * smoothstep(0.5, 0.68, fbm(vPos.xy * 3.2 + vPos.z)); // les toits gardent leur couleur
        else if (m == 5u) hold = 0.5 * smoothstep(0.55, 0.8, patchy);
        else if (m == 10u) hold = 0.25 + 0.55 * smoothstep(0.35, 0.65, patchy);
        else if (m == 4u) hold = 0.45 * smoothstep(0.4, 0.7, patchy);
        else if (m == 3u) hold = 0.72 + 0.28 * smoothstep(0.3, 0.55, patchy);
        float cover = uSnow * hold * smoothstep(0.3, 0.72, n.z);
        base = mix(base, vec3(0.74, 0.8, 0.9) * (0.93 + 0.1 * noise(vPos.xy * 24.0)), cover);
        metal *= 1.0 - cover;
        gloss *= 1.0 - cover * 0.8;
    }

    float ndl = dot(n, uSunDir);
    float diff = clamp((ndl + soft * 0.45) / (1.0 + soft * 0.45), 0.0, 1.0);
    float sh = m == 14u ? 1.0 : shadow(vPos, n) * cloudShade(vPos.xy);
    vec3 skyAmb = mix(vec3(0.5, 0.6, 0.78), vec3(0.034, 0.046, 0.1), uNight);
    vec3 bounce = mix(vec3(0.4, 0.36, 0.25), vec3(0.03, 0.027, 0.035), uNight);
    vec3 amb = mix(bounce, skyAmb, n.z * 0.5 + 0.5);
    vec3 extra = lamps(vPos) + headlights(vPos, n) + uFlash.rgb * uFlash.a * (0.35 + 0.65 * max(n.z, 0.0));
    vec3 color = base * (1.0 - metal * 0.6) * (uSunCol * diff * sh + amb + extra);
    if (m == 2u) color += base * uSunCol * sh * 0.22 * pow(max(dot(-v, uSunDir), 0.0), 2.0);
    if (gloss > 0.0) {
        vec3 r = reflect(-v, n);
        float fres = mix(0.07, 1.0, pow(1.0 - max(dot(n, v), 0.0), 4.0));
        vec3 f0 = mix(vec3(fres), base * 1.5, metal);
        vec3 refl = sky(normalize(vec3(r.xy, abs(r.z) * 0.9 + 0.05)));
        if (r.z < 0.0) refl *= mix(vec3(0.5, 0.55, 0.45), vec3(0.6), uNight);
        float hot = pow(max(dot(r, uSunDir), 0.0), mix(24.0, 260.0, gloss));
        color += f0 * (refl * gloss + extra * metal) + uSunCol * hot * sh * mix(vec3(0.7 * gloss), base * 2.0, metal);
    }
    // Pied des murs plus sombre : les volumes tiennent au sol
    if (n.z < 0.5 && m != 4u) color *= 0.78 + 0.22 * smoothstep(0.05, 0.5, vPos.z);
    outColor = vec4(color + glow, 1.0);
}`;

const waterVS =
    HEAD +
    `
layout(location = 0) in vec2 aCorner;
uniform mat4 uView;
uniform vec2 uCenter;
uniform float uLevel;
out vec3 vPos;
void main() { vPos = vec3(uCenter + aCorner * 260.0, uLevel); gl_Position = uView * vec4(vPos, 1.0); }`;

const waterFS =
    HEAD +
    NOISE +
    SKY +
    LIGHT +
    `
in vec3 vPos;
uniform sampler2D uShore; // distance à la plage, en cases
uniform vec4 uShoreArea;
uniform vec2 uCenter;
out vec4 outColor;
float waves(vec2 p) {
    float t = uTime * 0.55;
    return fbm(p * 0.9 + vec2(t, t * 0.6)) + 0.6 * fbm(p * 1.9 - vec2(t * 0.8, t)) + 0.22 * noise(p * 6.5 + vec2(-t * 2.0, t));
}
void main() {
    vec2 p = vPos.xy;
    vec2 uv = (p - uShoreArea.xy) * uShoreArea.zw;
    float d = texture(uShore, clamp(uv, 0.0, 1.0)).r + length(max(abs(uv - 0.5) - 0.5, 0.0) / uShoreArea.zw);
    float dist = length(uEye - vPos);
    float calm = 1.0 / (1.0 + dist * 0.018);
    vec2 e = vec2(0.09, 0.0);
    float h = waves(p);
    vec3 n = normalize(vec3((h - waves(p + e.xy)) * 0.5 * calm, (h - waves(p + e.yx)) * 0.5 * calm, e.x * 1.7));
    vec3 v = normalize(uEye - vPos);
    float sh = shadow(vPos, vec3(0, 0, 1)) * cloudShade(p);

    vec3 shallow = mix(vec3(0.14, 0.62, 0.6), vec3(0.012, 0.055, 0.085), uNight);
    vec3 mid = mix(vec3(0.02, 0.3, 0.42), vec3(0.005, 0.02, 0.048), uNight);
    vec3 deep = mix(vec3(0.008, 0.13, 0.27), vec3(0.003, 0.009, 0.026), uNight);
    float reef = fbm(p * 0.35 + 3.0) * 2.4;
    vec3 body = mix(mix(shallow, mid, smoothstep(0.1, 3.2 + reef, d)), deep, smoothstep(2.5, 11.0 + reef, d));
    body *= 0.55 + 0.45 * sh;
    // Caustiques près du bord
    float ca = pow(1.0 - abs(noise(p * 4.0 + uTime * 0.5) - noise(p * 4.6 - uTime * 0.4)), 9.0);
    body += shallow * ca * 0.45 * exp(-d * 0.8) * (1.0 - uNight * 0.7) * sh;

    float fres = 0.03 + 0.97 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
    vec3 r = reflect(-v, n);
    r.z = abs(r.z);
    vec3 color = mix(body, sky(r), fres);
    float glint = pow(max(dot(r, uSunDir), 0.0), 420.0);
    color += uSunCol * glint * 6.0 * sh;
    // Vagues qui viennent mourir sur la plage
    float edge = fbm(p * 2.2 + uTime * 0.12);
    float roll = sin(d * 5.2 + uTime * 1.1 + edge * 5.0) * 0.5 + 0.5;
    float foam = smoothstep(0.75, 0.98, roll) * smoothstep(1.7, 0.1, d) * smoothstep(0.32, 0.62, edge);
    foam = max(foam, smoothstep(0.17 + 0.1 * sin(uTime * 0.9 + edge * 6.0), 0.0, d) * 0.9);
    foam += smoothstep(0.76, 0.84, h / 1.45) * 0.05 * calm;
    vec3 light = uSunCol * 0.42 * sh + mix(vec3(0.5), vec3(0.06, 0.08, 0.16), uNight);
    color = mix(color, light, clamp(foam, 0.0, 1.0) * 0.85);
    color += lamps(vec3(p, 0.0)) * vec3(0.25, 0.3, 0.35) + uFlash.rgb * uFlash.a * (0.05 + 0.5 * fres);

    vec3 far = sky(normalize(vec3(-v.xy, 0.015)));
    color = mix(color, far, smoothstep(45.0, 210.0, length(p - uCenter)));
    outColor = vec4(color, clamp(smoothstep(-0.05, 0.85, d) * 0.55 + 0.42 + foam, 0.0, 1.0));
}`;

const screenVS =
    HEAD +
    `
layout(location = 0) in vec2 aCorner;
out vec2 vUv;
void main() { vUv = aCorner * 0.5 + 0.5; gl_Position = vec4(aCorner, 1.0, 1.0); }`;

const skyFS =
    HEAD +
    NOISE +
    SKY +
    `
in vec2 vUv;
uniform mat4 uInverse;
uniform vec3 uEye;
uniform float uTime;
out vec4 outColor;
void main() {
    vec4 q = uInverse * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
    vec3 d = normalize(q.xyz / q.w - uEye);
    vec3 c = sky(d);
    vec2 s = d.xy / (abs(d.z) + 0.2) * 70.0;
    float star = step(0.985, hash21(floor(s))) * smoothstep(0.35, 0.0, length(fract(s) - 0.5));
    outColor = vec4(c + star * uNight * step(0.02, d.z) * (0.6 + 0.4 * sin(uTime * 2.0 + s.x)), 1.0);
}`;

// Fumée, gouttes d'eau : tout est calculé à partir de la graine et de l'heure
const particleVS =
    HEAD +
    `
layout(location = 0) in vec4 aSource; // position, genre
layout(location = 1) in vec4 aSeed; // trois hasards et un angle
uniform mat4 uView;
uniform float uTime;
uniform float uPixel;
uniform float uNight;
out vec4 vColor;
void main() {
    int kind = int(aSource.w + 0.5);
    vec3 p = aSource.xyz;
    float speed = kind == 0 ? 0.16 : kind == 1 ? 0.75 : kind == 4 ? 1.1 : 1.0;
    float t = fract(uTime * speed + aSeed.x);
    float a = aSeed.y * 6.283, size;
    if (kind == 0) {
        p += vec3(t * 0.35 + (aSeed.y - 0.5) * 0.1 * t, t * 0.16 + (aSeed.z - 0.5) * 0.1 * t, t * 0.95);
        size = 0.13 + t * 0.42;
        vColor = vec4(mix(vec3(0.95), vec3(0.13, 0.14, 0.19), uNight), 0.13 * smoothstep(0.0, 0.12, t) * (1.0 - t));
    } else if (kind >= 5) { // neige, feuilles, pétales : aSeed.w est le départ
        t = fract(uTime * (kind == 5 ? 0.075 : 0.05) + aSeed.w);
        float sway = uTime * (kind == 5 ? 0.5 : 1.1) + aSeed.y * 40.0;
        p.z *= 1.0 - t;
        p.xy += vec3(sin(sway) + t * 2.0, cos(sway * 0.8), 0.0).xy * (kind == 5 ? 0.35 : 0.5);
        size = kind == 5 ? 0.05 + 0.03 * aSeed.z : 0.055 * (0.55 + 0.45 * abs(sin(sway * 2.0)));
        vec3 tint = kind == 5 ? vec3(1.5) : kind == 6 ? mix(vec3(1.0, 0.3, 0.05), vec3(1.0, 0.62, 0.1), aSeed.z) : vec3(1.4, 0.75, 0.9);
        vColor = vec4(tint * mix(1.0, 0.3, uNight), 0.9 * smoothstep(0.0, 0.08, t) * smoothstep(1.0, 0.92, t));
    } else if (kind == 3) {
        p += vec3((aSeed.y - 0.5) * 0.24, aSeed.z * 0.1 * t, sin(t * 3.14) * 0.1);
        size = 0.05 + 0.05 * t;
        vColor = vec4(mix(vec3(1.3), vec3(0.3, 0.45, 0.6), uNight), 0.3 * (1.0 - t));
    } else {
        float up = kind == 1 ? 2.9 : kind == 4 ? 1.5 : 2.0, out_ = kind == 1 ? 0.42 : kind == 4 ? 0.09 : 0.75;
        if (kind == 2) a = aSeed.w + (aSeed.y - 0.5) * 0.1;
        float l = kind == 1 ? 1.0 + aSeed.z * 0.15 : 1.0;
        p += vec3(cos(a) * out_ * t * l, sin(a) * out_ * t * l, (up * t - (up + (kind == 1 ? 0.85 : 0.0)) * t * t) * 0.62);
        size = 0.035 + 0.012 * aSeed.z;
        vColor = vec4(mix(vec3(1.3, 1.45, 1.5), vec3(0.45, 0.95, 1.4), uNight), 0.75);
    }
    gl_Position = uView * vec4(p, 1.0);
    gl_PointSize = clamp(size * uPixel / gl_Position.w, 1.0, 220.0);
}`;

const particleFS =
    HEAD +
    `
in vec4 vColor;
out vec4 outColor;
void main() {
    float r = length(gl_PointCoord - 0.5) * 2.0;
    outColor = vec4(vColor.rgb, vColor.a * smoothstep(1.0, 0.25, r));
}`;

const fireworkVS =
    HEAD +
    `
layout(location = 0) in vec4 aSpark; // direction, hasard
uniform mat4 uView;
uniform vec4 uBurst; // centre, temps
uniform vec4 uColor;
uniform vec4 uColor2;
uniform float uPixel;
out vec4 vColor;
void main() {
    float t = uBurst.w;
    vec3 p = uBurst.xyz;
    float size, power;
    if (t < 0.0) { // montée
        float k = -t + aSpark.w * 0.22;
        p.z -= k * k * 6.5;
        p.xy += aSpark.xy * 0.02;
        size = 0.05; power = 3.0 * (1.0 - aSpark.w);
    } else {
        float reach = 1.0 - exp(-t * 2.6);
        p += aSpark.xyz * reach * (2.1 + aSpark.w * 0.6) - vec3(0, 0, t * t * 0.42);
        float life = clamp(1.0 - t / (1.5 + aSpark.w * 0.8), 0.0, 1.0);
        float spark = t > 0.8 ? 0.45 + 0.55 * step(0.4, fract(t * 11.0 + aSpark.w * 17.0)) : 1.0;
        size = 0.13 * (0.4 + 0.6 * life); power = 4.5 * life * life * spark;
    }
    vec3 c = aSpark.w > 0.55 ? uColor2.rgb : uColor.rgb;
    vColor = vec4(mix(c, vec3(1.0), t < 0.12 ? 0.6 : 0.08) * power * uColor.w, 1.0);
    gl_Position = uView * vec4(p, 1.0);
    gl_PointSize = clamp(size * uPixel / gl_Position.w, 1.5, 60.0);
}`;

const sparkFS =
    HEAD +
    `
in vec4 vColor;
out vec4 outColor;
void main() {
    float r = length(gl_PointCoord - 0.5) * 2.0;
    outColor = vec4(vColor.rgb * pow(max(1.0 - r, 0.0), 1.6), 0.0);
}`;

/* ---------- Composition ---------- */

const aoFS =
    HEAD +
    NOISE +
    `
in vec2 vUv;
uniform sampler2D uDepth;
uniform mat4 uProjInv;
uniform vec2 uProj; // échelle x et y de la projection
out vec4 outColor;
vec3 at(vec2 uv) {
    vec4 q = uProjInv * vec4(vec3(uv, texture(uDepth, uv).r) * 2.0 - 1.0, 1.0);
    return q.xyz / q.w;
}
void main() {
    vec3 p = at(vUv);
    vec2 px = 1.0 / vec2(textureSize(uDepth, 0));
    vec3 l = at(vUv - vec2(px.x, 0)), r = at(vUv + vec2(px.x, 0)), d = at(vUv - vec2(0, px.y)), u = at(vUv + vec2(0, px.y));
    vec3 dx = abs(l.z - p.z) < abs(r.z - p.z) ? p - l : r - p;
    vec3 dy = abs(d.z - p.z) < abs(u.z - p.z) ? p - d : u - p;
    vec3 n = normalize(cross(dx, dy));
    float turn = hash21(gl_FragCoord.xy) * 6.283, sum = 0.0;
    const float R = 0.55;
    for (int i = 0; i < 12; i++) {
        float k = (float(i) + 0.5) / 12.0, a = turn + float(i) * 2.4;
        vec2 uv = vUv + vec2(cos(a), sin(a)) * k * R * uProj * 0.5 / -p.z;
        vec3 q = at(uv) - p;
        float len = length(q);
        sum += max(dot(n, q / (len + 1e-4)) - 0.08, 0.0) * smoothstep(R * 1.6, 0.0, len);
    }
    outColor = vec4(clamp(1.0 - sum / 12.0 * 2.3, 0.0, 1.0));
}`;

const downFS =
    HEAD +
    `
in vec2 vUv;
uniform sampler2D uImage;
out vec4 outColor;
void main() {
    vec2 h = 0.5 / vec2(textureSize(uImage, 0));
    vec3 c = texture(uImage, vUv).rgb * 4.0;
    c += texture(uImage, vUv + h * 2.0).rgb + texture(uImage, vUv - h * 2.0).rgb;
    c += texture(uImage, vUv + vec2(h.x, -h.y) * 2.0).rgb + texture(uImage, vUv + vec2(-h.x, h.y) * 2.0).rgb;
    outColor = vec4(min(c / 8.0, vec3(30.0)), 1.0);
}`;

const upFS =
    HEAD +
    `
in vec2 vUv;
uniform sampler2D uImage;
out vec4 outColor;
void main() {
    vec2 h = 1.0 / vec2(textureSize(uImage, 0));
    vec3 c = vec3(0);
    for (int i = 0; i < 4; i++) {
        float a = float(i) * 1.5708;
        c += texture(uImage, vUv + vec2(cos(a), sin(a)) * h).rgb;
        c += texture(uImage, vUv + vec2(cos(a + 0.785), sin(a + 0.785)) * h * 0.7).rgb * 2.0;
    }
    outColor = vec4(c / 12.0, 1.0);
}`;

const finalFS =
    HEAD +
    NOISE +
    `
in vec2 vUv;
uniform sampler2D uImage;
uniform sampler2D uBlur;
uniform sampler2D uBloom;
uniform sampler2D uAo;
uniform float uNight;
uniform float uTime;
uniform float uTilt;
out vec4 outColor;
vec3 film(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main() {
    vec2 px = 1.0 / vec2(textureSize(uAo, 0));
    float ao = 0.0;
    for (int i = 0; i < 4; i++) ao += texture(uAo, vUv + (vec2(i % 2, i / 2) * 2.0 - 1.0) * px).r;
    vec3 c = texture(uImage, vUv).rgb;
    float blur = smoothstep(0.24, 0.56, abs(vUv.y - 0.47)) * uTilt;
    c = mix(c, texture(uBlur, vUv).rgb, blur);
    c *= mix(1.0, ao * 0.25, 0.85 * (1.0 - blur * 0.5));
    c += texture(uBloom, vUv).rgb * mix(0.022, 0.06, uNight);
    c = film(c * mix(0.62, 0.95, uNight));
    float grey = dot(c, vec3(0.3, 0.59, 0.11));
    c = mix(vec3(grey), c, 1.1);
    c = mix(c, c * c * (3.0 - 2.0 * c), 0.22);
    vec2 q = vUv - 0.5;
    c *= 1.0 - dot(q, q) * 0.42;
    c = pow(max(c, 0.0), vec3(1.0 / 2.2));
    outColor = vec4(c + (hash21(gl_FragCoord.xy + fract(uTime)) - 0.5) / 160.0, 1.0);
}`;

module.exports = {
    sceneVS,
    shadowFS,
    sceneFS,
    waterVS,
    waterFS,
    screenVS,
    skyFS,
    particleVS,
    particleFS,
    fireworkVS,
    sparkFS,
    aoFS,
    downFS,
    upFS,
    finalFS
};
