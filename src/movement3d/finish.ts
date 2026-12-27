/**
 * Metal, ruby and blued steel for the 3D movement.
 *
 * Watch finishing is micro-geometry: Geneva stripes, perlage and sunburst
 * brushing are all just grooves cut in different directions. So each
 * finish here only decides which way the grooves run at a point; the
 * anisotropic reflection does the rest, and responds to light and camera
 * the way the real thing does. Only faces that look straight up are
 * finished. Bevels stay polished, which is what makes them catch light.
 */
import * as THREE from 'three';

export type Finish = 'polish' | 'stripes' | 'perlage' | 'circular' | 'sunburst' | 'grain' | 'ruby';

export interface FinishOptions {
  finish: Finish;
  color: THREE.ColorRepresentation;
  roughness?: number;
  /** Colour and roughness of the polished bevels and walls. */
  edge?: THREE.ColorRepresentation;
  edgeRoughness?: number;
  /** Strength of the directional grooves, 0..1. */
  anisotropy?: number;
  /** Groove or stripe direction in degrees, and stripe width in units. */
  direction?: number;
  width?: number;
  /** 1 for metal, the default; 0 for enamel and lacquer. */
  metal?: number;
  /** Depth of a stone, for ruby. */
  depth?: number;
  /**
   * 0..1, how fast the part is moving. Highlights widen with it, so the
   * few exposures in a frame merge into a smear instead of a comb.
   */
  speed?: { value: number };
  /**
   * Widens each of `count` parts spaced evenly around the axis. Copies of
   * a part overlap evenly only when it is a whole number of steps wide.
   */
  stretch?: { count: number; amount: { value: number } };
}

/** Uniforms every material shares; the lens and studio write to them. */
export const shared = {
  /** Top-down map of the movement: colour in rgb, height in a. */
  uRelief: { value: null as THREE.Texture | null },
  /** Relief window: centre xy, half size. */
  uReliefRect: { value: new THREE.Vector3(0, 0, 1) },
  /** 0..1, how much close reflections show: none once parts are apart. */
  uClose: { value: 1 },
  /** Per-sample random offsets for reflection tracing. */
  uSeed: { value: new THREE.Vector4() },
};

const KIND: Record<Finish, number> = {
  polish: 0,
  stripes: 1,
  perlage: 2,
  circular: 3,
  sunburst: 4,
  grain: 5,
  ruby: 6,
};

const VERTEX_PARS = /* glsl */ `
varying vec3 vPart;
varying vec3 vPartN;
varying vec3 vPartX;
varying vec3 vPartY;
varying vec3 vMove;
`;

const VERTEX_MAIN = /* glsl */ `
vPart = transformed;
vPartN = objectNormal;
vPartX = normalMatrix * vec3( 1.0, 0.0, 0.0 );
vPartY = normalMatrix * vec3( 0.0, 1.0, 0.0 );
vMove = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
`;

const FRAGMENT_PARS = /* glsl */ `
varying vec3 vPart;
varying vec3 vPartN;
varying vec3 vPartX;
varying vec3 vPartY;
varying vec3 vMove;
// Rough plate blurs what it reflects, so it needs fewer, longer steps.
#if KIND == 2
	#define TRACE_STEPS 5
	#define TRACE_GROWTH 2.3
#else
	#define TRACE_STEPS 8
	#define TRACE_GROWTH 1.72
#endif
uniform sampler2D uRelief;
uniform vec3 uReliefRect;
uniform vec4 uSeed;
uniform float uClose;
uniform float uDim;
uniform vec3 uEdge;
uniform float uEdgeRough;
uniform float uGroove;
uniform float uDirection;
uniform float uWidth;
uniform float uDepth;
uniform float uSpeed;

#define SPOT( CELL, SHIFT ) { \\
	vec2 c = CELL; \\
	float h = hash2( c ); \\
	vec2 d = vPart.xy - ( c + vec2( 0.5 + SHIFT, 0.5 ) + ( vec2( h, fract( h * 57.0 ) ) - 0.5 ) * 0.05 ) * vec2( s, s * 0.8 ); \\
	float on = step( dot( d, d ), R * R ); \\
	best = mix( best, d, on ); \\
	id = mix( id, c, on ); \\
}

float hash1( float n ) { return fract( sin( n * 91.3458 ) * 47453.5453 ); }
float hash2( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float noise1( float x ) {
	float i = floor( x ), f = fract( x );
	return mix( hash1( i ), hash1( i + 1.0 ), f * f * ( 3.0 - 2.0 * f ) ) * 2.0 - 1.0;
}
float noise2( vec2 p ) {
	vec2 i = floor( p ), f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( hash2( i ), hash2( i + vec2( 1, 0 ) ), f.x ), mix( hash2( i + vec2( 0, 1 ) ), hash2( i + vec2( 1, 1 ) ), f.x ), f.y ) * 2.0 - 1.0;
}
// Fine tool marks along a coordinate, fading out before they alias.
float toolMarks( float x ) {
	float w = fwidth( x );
	return noise1( x * 2.2 ) * ( 1.0 - smoothstep( 0.25, 0.8, w * 2.2 ) )
		+ 0.6 * noise1( x * 0.7 + 17.0 ) * ( 1.0 - smoothstep( 0.25, 0.8, w * 0.7 ) );
}

// What a reflected ray meets inside the movement. Marches the top-down
// relief, so a polished rim picks up the wheel and plate beside it
// instead of glowing with sky it cannot see. Rough metal reads blurrier
// levels of the map, which is both softer and cheaper than more rays.
vec4 traceMovement( vec3 from, vec3 dir, float rough, float jitter ) {
	vec3 seen = vec3( 0.0 );
	float open = 1.0;
	float t = 1.5 + 1.5 * jitter;
	for ( int i = 0; i < TRACE_STEPS; i ++ ) {
		vec3 q = from + dir * t;
		vec2 uv = ( q.xy - uReliefRect.xy ) / uReliefRect.z * 0.5 + 0.5;
		if ( q.z > 145.0 || open < 0.05 || uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 ) break;
		float spread = 1.0 + t * ( 0.15 + 2.2 * rough );
		vec4 r = textureLod( uRelief, uv, log2( spread * 1.55 ) );
		float below = r.a - q.z;
		float soft = 0.5 + spread * 0.35;
		float hit = smoothstep( 0.2, 0.2 + soft, below ) * ( 1.0 - smoothstep( 12.0 + t * 0.6, 20.0 + t, below ) );
		seen += open * hit * r.rgb;
		open *= 1.0 - hit;
		t *= TRACE_GROWTH;
	}
	return vec4( seen, 1.0 - open );
}
`;

const SURFACE = /* glsl */ `
vec3 partX = normalize( vPartX );
vec3 partY = normalize( vPartY );
// At speed only the average tone of a part survives, not its facets.
vec3 baseNormal = normalize( mix( normal, cross( partX, partY ), 0.96 * uSpeed ) );
float finished = KIND == 0 || KIND == 6 ? 0.0 : max( uSpeed, smoothstep( 0.93, 0.985, vPartN.z ) );
vec2 groove = vec2( 1.0, 0.0 );
vec2 lean = vec2( 0.0 );
float marks = 0.0;
float wear = 0.0;

#if KIND == 1
{
	// Geneva stripes: a rotating stick dragged in straight lines, so each
	// stripe is a shallow trough of arcs.
	float cd = cos( uDirection ), sd = sin( uDirection );
	vec2 q = vec2( cd * vPart.x + sd * vPart.y, - sd * vPart.x + cd * vPart.y );
	float cell = q.y / uWidth;
	float f = fract( cell ) - 0.5;
	float turn = f * 0.85 + 0.25;
	groove = vec2( cd * cos( turn ) - sd * sin( turn ), sd * cos( turn ) + cd * sin( turn ) );
	float ridge = smoothstep( 0.44, 0.5, abs( f ) );
	lean = vec2( - sd, cd ) * ( - f * 0.02 + sign( f ) * ridge * 0.025 );
	marks = toolMarks( ( q.x - cos( turn ) * uWidth * 0.9 ) * 1.7 + floor( cell ) * 31.0 ) * 0.05;
	wear = ridge * 0.06;
}
#elif KIND == 2
{
	// Perlage: overlapping spots, each ground by a small spinning peg. The
	// last spot laid down wins.
	float s = uWidth;
	float R = s * 0.74;
	vec2 g = vPart.xy / vec2( s, s * 0.8 );
	// Rows were laid bottom to top, each left to right. At this spacing a
	// spot always covers its own cell, so only the cell, its right-hand
	// neighbour and the same pair one row up can be on top.
	vec2 best = vec2( 0.0 );
	vec2 id = vec2( 0.0 );
	float row = floor( g.y );
	float shift = 0.5 * mod( row, 2.0 );
	float shiftUp = 0.5 - shift;
	SPOT( vec2( floor( g.x - shift ), row ), shift )
	SPOT( vec2( floor( g.x - shift ) + 1.0, row ), shift )
	SPOT( vec2( floor( g.x - shiftUp ), row + 1.0 ), shiftUp )
	SPOT( vec2( floor( g.x - shiftUp ) + 1.0, row + 1.0 ), shiftUp )
	float r = max( length( best ), 1e-3 );
	vec2 radial = best / r;
	groove = vec2( - radial.y, radial.x );
	float rim = smoothstep( 0.91, 1.0, r / R );
	// Each touch of the peg lands a little differently, and pushes up a
	// fine burr around its edge.
	lean = vec2( hash2( id + 3.0 ) - 0.5, hash2( id + 9.0 ) - 0.5 ) * 0.035 - radial * ( 0.01 * r / R + rim * 0.06 );
	marks = toolMarks( r * 2.1 + hash2( id ) * 40.0 ) * 0.1;
	wear = ( hash2( id + 5.0 ) - 0.5 ) * 0.1 - rim * 0.08;
}
#elif KIND == 3
{
	float r = max( length( vPart.xy ), 1e-3 );
	groove = vec2( - vPart.y, vPart.x ) / r;
	marks = toolMarks( r * 2.4 ) * 0.045;
}
#elif KIND == 4
{
	float r = max( length( vPart.xy ), 1e-3 );
	groove = vPart.xy / r;
	marks = toolMarks( atan( vPart.y, vPart.x ) * 90.0 ) * 0.05;
}
#elif KIND == 5
{
	groove = vec2( cos( uDirection ), sin( uDirection ) );
	marks = toolMarks( dot( vPart.xy, vec2( - groove.y, groove.x ) ) * 2.2 ) * 0.05;
}
#endif

vec3 grooveV = normalize( partX * groove.x + partY * groove.y );
vec3 acrossV = normalize( cross( baseNormal, grooveV ) );
normal = normalize( baseNormal + finished * ( acrossV * marks + partX * lean.x + partY * lean.y ) );
// Nothing is perfectly clean: faint smears break up the polish.
float smear = noise2( vMove.xy * 0.045 + vMove.z ) * 0.5 + noise2( vMove.xy * 0.21 ) * 0.5;
#if KIND == 1 || KIND == 2
	// Only the bevel is polished; the flank below it is left satin.
	float flank = 1.0 - smoothstep( 0.05, 0.3, abs( vPartN.z ) );
#else
	float flank = 0.0;
#endif
roughnessFactor = mix( mix( uEdgeRough, 0.36, flank ), roughnessFactor + wear, finished ) * ( 1.0 + 0.02 * smear );
roughnessFactor = mix( roughnessFactor, max( roughnessFactor, 0.62 ), uSpeed );
diffuseColor.rgb = mix( uEdge, diffuseColor.rgb, finished );
`;

const ANISOTROPY = /* glsl */ `
#ifdef USE_ANISOTROPY
	material.anisotropy = uGroove * finished;
	material.anisotropyB = normalize( grooveV - normal * dot( grooveV, normal ) );
	material.anisotropyT = cross( material.anisotropyB, normal );
	material.alphaT = mix( pow2( material.roughness ), 1.0, pow2( material.anisotropy ) );
#endif
`;

const REFLECTIONS = /* glsl */ `
{
	// The key lamp is a wide softbox, already present in the environment.
	// Its direct term is only for surfaces too rough to mirror it.
	reflectedLight.directSpecular *= smoothstep( 0.14, 0.34, material.roughness );

	float grain = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
	vec3 rnd = fract( vec3( grain ) + uSeed.xyz + vec3( 0.0, 0.33, 0.71 ) ) * 2.0 - 1.0;
	vec3 view = normalize( vViewPosition );
	vec3 bounce = reflect( - view, normal );
	bounce = normalize( bounce + rnd * material.roughness * 0.35 );
	vec3 outward = transformNormalByInverseViewMatrix( baseNormal, viewMatrix );
	if ( uClose > 0.0 ) {
		vec4 hit = traceMovement( vMove + outward * 0.8, transformDirectionByInverseViewMatrix( bounce, viewMatrix ), material.roughness, fract( grain + uSeed.w ) );
		// The map holds one instant, so a fast part would meet its own ghost.
		hit *= ( 1.0 - uSpeed ) * uClose;
		radiance = radiance * ( 1.0 - hit.a ) + hit.rgb;
	}
}
`;

const RUBY = /* glsl */ `
#if KIND == 6
{
	// Light through a synthetic ruby: bend in at the surface, bounce off
	// the setting below, lose blue and green along the way.
	vec3 eye = transformDirectionByInverseViewMatrix( normalize( vViewPosition ), viewMatrix );
	vec3 n = transformNormalByInverseViewMatrix( normal, viewMatrix );
	vec3 inside = refract( - eye, n, 1.0 / 1.76 );
	float path = 2.0 * uDepth / max( 0.25, abs( inside.z ) ) * ( 1.0 + 0.55 * noise2( vPart.xy * 0.16 + vPart.z * 0.3 ) );
	// The cup of the setting throws light back from the main softbox side.
	vec3 back = normalize( vec3( inside.xy + n.xy * 0.8 + vec2( -0.3, 0.35 ), abs( inside.z ) ) );
	vec3 light = textureLod( envMap, envMapRotation * back, roughnessToMip( 0.3 ) ).rgb * envMapIntensity;
	vec3 deep = textureLod( envMap, envMapRotation * normalize( back + n * 0.6 ), roughnessToMip( 0.7 ) ).rgb * envMapIntensity;
	vec3 through = exp( - path * vec3( 0.03, 0.62, 0.3 ) );
	float leave = 1.0 - pow( 1.0 - saturate( dot( eye, n ) ), 4.0 );
	totalEmissiveRadiance += leave * through * ( light * 0.4 + deep * 0.3 ) + vec3( 0.05, 0.0012, 0.005 ) * ( 0.4 + 0.6 * leave );
}
#endif
`;

/** `dim` scales all the light that leaves the metal. */
export function makeMaterial(o: FinishOptions, dim = { value: 1 }): THREE.MeshPhysicalMaterial {
  const ruby = o.finish === 'ruby';
  const grooved = !ruby && o.finish !== 'polish';
  const m = new THREE.MeshPhysicalMaterial({
    color: o.color,
    metalness: ruby ? 0 : (o.metal ?? 1),
    roughness: o.roughness ?? 0.3,
    anisotropy: grooved ? 1 : 0,
    ior: ruby ? 1.76 : 1.5,
  });
  const own = {
    uEdge: { value: new THREE.Color(o.edge ?? o.color) },
    uEdgeRough: { value: o.edgeRoughness ?? (ruby ? 0.05 : o.finish === 'polish' ? (o.roughness ?? 0.1) : 0.12) },
    uGroove: { value: o.anisotropy ?? 0.72 },
    uDirection: { value: ((o.direction ?? 0) * Math.PI) / 180 },
    uWidth: { value: o.width ?? 14 },
    uDepth: { value: o.depth ?? 5 },
    uSpeed: o.speed ?? { value: 0 },
    uStretch: o.stretch?.amount ?? { value: 1 },
    uDim: dim,
  };
  m.userData.own = own;
  m.defines = { ...m.defines, KIND: KIND[o.finish] };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, own);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <project_vertex>', `${VERTEX_MAIN}\n#include <project_vertex>`);
    if (o.stretch) {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uStretch;').replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          float pitch = ${((2 * Math.PI) / o.stretch.count).toFixed(6)};
          float around = atan( position.y, position.x );
          float middle = ( floor( around / pitch ) + 0.5 ) * pitch;
          around = middle + ( around - middle ) * uStretch;
          transformed.xy = length( position.xy ) * vec2( cos( around ), sin( around ) );
        }`,
      );
    }
    s.fragmentShader = s.fragmentShader
      .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\n${FRAGMENT_PARS}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${SURFACE}`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${ANISOTROPY}`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${REFLECTIONS}\n${RUBY}`)
      .replace('#include <opaque_fragment>', 'outgoingLight *= uDim;\n#include <opaque_fragment>');
  };
  m.customProgramCacheKey = () => `movement-${o.finish}-${o.stretch?.count ?? 0}`;
  return m;
}

/** Retint a train material live (spectral brightness → gilding). */
export function tint(m: THREE.MeshPhysicalMaterial, face: THREE.Color, edge: THREE.Color): void {
  m.color.copy(face);
  (m.userData.own.uEdge.value as THREE.Color).copy(edge);
}
