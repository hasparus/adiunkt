export const vertex = `#version 300 es
out vec2 uv;
void main(){
  vec2 point = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  uv = point * 2.0 - 1.0;
  gl_Position = vec4(uv, 0.0, 1.0);
}`;

export const fragment = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
uniform sampler2D beforeImage;
uniform sampler2D afterImage;
uniform vec4 beforeRect;
uniform vec4 afterRect;
uniform vec2 center;
uniform float radius;
uniform vec2 tilt;
uniform bool approve;

float band(float x, float width, float feather) {
  return 1.0 - smoothstep(width, width + feather, abs(x));
}

vec4 imageAt(sampler2D image, vec4 rect, vec2 point, float lod) {
  vec2 pos = (point - rect.xy) / rect.zw;
  vec2 d = abs(point - rect.xy - rect.zw * .5) - rect.zw * .5 + 8.0;
  float edge = length(max(d,0.0)) + min(max(d.x,d.y),0.0) - 8.0;
  return vec4(textureLod(image,pos,lod).rgb,1.0-smoothstep(-1.0,1.0,edge));
}

vec4 page(vec2 point, float lod) {
  vec4 a = imageAt(beforeImage,beforeRect,point,lod);
  vec4 b = imageAt(afterImage,afterRect,point,lod);
  return vec4(a.rgb * a.a + b.rgb * b.a, a.a + b.a);
}

vec3 reflection(vec3 ray) {
  vec2 p = ray.xy;
  vec3 room = mix(vec3(.32,.33,.36), vec3(.82,.87,.91), smoothstep(-.2,.35,p.y));
  vec2 pane = vec2(.93*p.x-.36*p.y, .36*p.x+.93*p.y);
  float softbox = band(pane.x+.17,.52,.06)*band(pane.y-.65,.18,.045);
  float frame = band(pane.x+.34,.018,.02);
  float strip = band(pane.x-.64,.056,.03)*band(pane.y+.40,.42,.08);
  float bounce = band(pane.y+.81,.045,.035)*band(pane.x,.59,.22);
  vec2 probe = center + vec2(p.x,-p.y)*beforeRect.w*1.14;
  vec4 reflected = page(probe, 4.5);
  room = mix(room, reflected.rgb, reflected.a * .65);
  return room + vec3(1.0,.994,.96) * (softbox*(1.0-frame)*1.75 + strip*.98 + bounce*.95);
}

void main(){
  float r = length(uv);
  float pixel = fwidth(r);
  if(r>1.0) discard;
  vec2 radial = uv / max(r,.0001);
  float shoulder = smoothstep(.44,1.0,r);
  float angle = .18*r + .57*shoulder + .78*pow(r,12.0);
  vec3 normal = normalize(vec3(radial*sin(angle)+tilt*.055,cos(angle)));
  vec3 incident = normalize(vec3(tilt*.24,-1.0));
  vec3 reflected = reflect(incident,normal);
  vec3 transmitted = refract(vec3(0,0,-1),normal,1.0/1.49);
  float thickness = 1.05 - .28*shoulder;
  vec2 travel = transmitted.xy * thickness / -transmitted.z;
  vec2 screen = vec2(1,-1)*radius;
  vec2 sampleAt = center + (uv+travel)*screen;
  vec2 split = travel * screen * .022;
  vec4 behind = page(sampleAt, mix(2.4,.75,shoulder));
  float coverage = behind.a;
  vec3 body = behind.rgb;
  if(coverage>.99){
    body.r = page(sampleAt+split,1.6).r;
    body.b = page(sampleAt-split,1.6).b;
  }
  float facing = clamp(dot(-incident,normal),0.,1.);
  float fresnel = .04+.96*pow(1.-facing,5.);
  float edge = band(r-.904,.024,.075);
  float lip = smoothstep(.89,.99,r);
  float weight = min(.96,fresnel+.16*shoulder+.23*edge);
  vec3 environment = reflection(reflected);
  float glint = pow(max(0.,dot(radial,normalize(vec2(-.66,.75)-tilt*.32))),9.);
  float caustic = pow(max(0.,dot(radial,normalize(vec2(.56,-.83)+tilt*.35))),5.);
  float focus = band(r-.79,.008,.075) * caustic;
  vec3 tint = approve ? vec3(.04,.31,.217) : vec3(.99,1.,1.);
  float opacity = approve ? .82 : .13 + .32*(1.-shoulder);
  float alpha = mix(opacity,1.,coverage);
  vec3 base = tint * opacity + body*(1.-opacity);
  base *= 1.-.055*shoulder-.09*edge;
  vec3 light = environment * (approve ? vec3(.68,.81,.76) : vec3(1.0));
  vec3 result = mix(base,light,weight);
  alpha = mix(alpha,1.,weight);
  result += vec3(.94,1.,.98) * (.16*focus+.09*glint*shoulder+.08*shoulder*caustic);
  result = mix(result,vec3(1.),lip*(.22+.77*glint+.66*caustic));
  color = vec4(min(result,vec3(alpha)),alpha) * (1.-smoothstep(1.-pixel,1.,r));
}`;
