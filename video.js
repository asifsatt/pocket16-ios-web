'use strict';
// Draws the game with WebGL 2. Modes: 'original', 'hd' (smooth outlines), 'enhanced' (HD plus
// depth shadows, extra shades and light). Pixels come from the core as RGBA; alpha is the layer
// (0 backdrop, 1 far, 2 near, 3 sprite, 4 score and text), times 60.
function makeVideo(canvas) {
  const VS = `#version 300 es
out vec2 uv;void main(){vec2 p=vec2(gl_VertexID&1,gl_VertexID>>1)*2.;uv=p;gl_Position=vec4(p*2.-1.,0,1);}`;
  const HEAD = `#version 300 es
precision highp float;precision highp int;
in vec2 uv;out vec4 o;uniform sampler2D t;uniform vec2 size,outSize;
`;
  const COPY = HEAD + `uniform float flip;void main(){o=vec4(texture(t,vec2(uv.x,flip>.5?1.-uv.y:uv.y)).rgb,1.);}`;

  // Edge-directed enlargement. For each corner of a pixel, compare the colour change along the two
  // diagonals (the xBR idea by Hyllian); if an outline runs across the corner, cut it at 45 degrees
  // or at a shallower slope when the outline continues.
  const EDGE = HEAD + `
vec4 P(ivec2 p){return texelFetch(t,clamp(p,ivec2(0),ivec2(size)-1),0);}
float d(vec4 a,vec4 b){vec3 c=a.rgb-b.rgb;float y=dot(c,vec3(.299,.587,.114));
 return abs(y)*48.+abs(dot(c,vec3(-.169,-.331,.5)))*7.+abs(dot(c,vec3(.5,-.419,-.081)))*6.;}
bool eq(vec4 a,vec4 b){return d(a,b)<3.;}
void main(){
 vec2 g=uv*size;ivec2 c=ivec2(floor(g));vec2 f=fract(g)-.5;float aa=.5*size.x/outSize.x*1.4;
 vec4 E=P(c),r=E;
 ivec2 u=ivec2(1,0),v=ivec2(0,1);
 for(int i=0;i<4;i++){
  vec2 q=vec2(dot(f,vec2(u)),dot(f,vec2(v)));
  if(q.x+q.y>-.1){
   vec4 F=P(c+u),H=P(c+v);
   if(F!=E&&H!=E){
    vec4 I=P(c+u+v),C=P(c+u-v),G=P(c-u+v),B=P(c-v),D=P(c-u),F4=P(c+2*u),H5=P(c+2*v),I4=P(c+2*u+v),I5=P(c+u+2*v);
    float a=d(E,C)+d(E,G)+d(I,H5)+d(I,F4)+4.*d(H,F);
    float b=d(H,D)+d(H,I5)+d(F,I4)+d(F,B)+4.*d(E,I);
    bool ok=(!eq(F,B)&&!eq(F,C))||(!eq(H,D)&&!eq(H,G))||(eq(E,I)&&((!eq(F,F4)&&!eq(F,I4))||(!eq(H,H5)&&!eq(H,I5))))||eq(E,G)||eq(E,C);
    if(a<b&&ok){
     float fg=d(F,G),hc=d(H,C);
     bool l=2.*fg<=hc&&E!=G&&D!=G,up=fg>=2.*hc&&E!=C&&B!=C;
     float k=smoothstep(-aa,aa,(q.x+q.y-.5)*.7071);
     if(l)k=max(k,smoothstep(-aa,aa,(q.y+.5*q.x-.25)*.894));
     if(up)k=max(k,smoothstep(-aa,aa,(q.x+.5*q.y-.25)*.894));
     vec4 n=d(E,F)<=d(E,H)?F:H;
     r=vec4(mix(r.rgb,n.rgb,k),k>.5?n.a:r.a);
    }}}
  ivec2 w=u;u=v;v=-w;
 }
 o=r;}`;

  const RICH = HEAD + `
float L(vec2 p){return floor(texture(t,p).a*255./60.+.5);}
vec3 lin(vec3 c){return c*c;}
float hash(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
void main(){
 vec2 x=1./size,p=vec2(uv.x,1.-uv.y);
 vec4 e=texture(t,p);float l=floor(e.a*255./60.+.5);
 if(l>3.5){o=vec4(e.rgb,1.);return;} // keep the score and messages crisp
 vec3 base=lin(e.rgb);
 // Extra shades: blend neighbouring steps of the same material into gradients, never across outlines.
 vec3 s=base;float w=1.;
 for(int i=0;i<16;i++){
  float a=float(i)*2.39996,r=.35+1.9*sqrt((float(i)+.5)/16.);
  vec4 n=texture(t,p+vec2(cos(a),sin(a))*r*x);
  vec3 q=n.rgb-e.rgb;
  float k=exp(-dot(q,q)*90.)*step(abs(n.a-e.a),.05);
  s+=lin(n.rgb)*k;w+=k;
 }
 vec3 c=s/w;
 // Light from the upper left: rims where a nearer layer ends, shade on the far side.
 float hi=0.,lo=0.;
 if(l>1.5){for(int i=1;i<=3;i++){vec2 z=vec2(.62,.78)*float(i)*.75*x;
   hi+=step(L(p-z),l-.5);lo+=step(L(p+z),l-.5);}
  c*=1.+.11*hi-.09*lo;}
 // Soft shadow from every nearer layer onto what is behind it.
 float sh=0.;
 for(int i=0;i<12;i++){
  float a=float(i)*2.39996,r=1.7*sqrt((float(i)+.5)/12.);
  float n=L(p-(vec2(3.,3.4)+vec2(cos(a),sin(a))*r)*x);
  if(n<3.5&&n>max(l,1.)+.5)sh+=n>2.5&&l>1.5?.8:1.;
 }
 c*=1.-.42*sh/12.;
 // Distance: far scenery is a touch cooler and lighter toward the horizon.
 if(l<1.5&&dot(base,vec3(1))>.02)c=mix(c,c*vec3(.93,1.,1.1)+vec3(.012,.02,.035),.35+.45*p.y);
 else c*=1.05-.1*p.y;
 // Glow from bright, vivid pixels.
 vec3 gl=vec3(0);
 for(int i=0;i<12;i++){float a=float(i)*2.39996+1.,r=1.+4.*sqrt((float(i)+.5)/12.);
  vec4 n=texture(t,p+vec2(cos(a),sin(a))*r*x);vec3 q=lin(n.rgb);
  float m=max(q.r,max(q.g,q.b)),mi=min(q.r,min(q.g,q.b));
  if(n.a<.9)gl+=q*smoothstep(.45,1.,m)*smoothstep(.2,.8,m-mi);}
 c+=gl/12.*.3;
 float y=dot(c,vec3(.25,.65,.1));
 c=max(mix(vec3(y),c,1.14),0.);
 c=sqrt(c);c=mix(c,c*c*(3.-2.*c),.16);
 o=vec4(c+(hash(gl_FragCoord.xy)-.5)/255.,1.);}`;

  let gl, prog, src, fbo, big, lost = false, W = 0, H = 0;
  function compile(fs) {
    const p = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw Error(gl.getProgramInfoLog(p));
    const u = n => gl.getUniformLocation(p, n);
    return {p, size: u('size'), out: u('outSize'), flip: u('flip')};
  }
  const texture = filter => {
    const x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, filter);
    return x;
  };
  function init() {
    prog = {copy: compile(COPY), edge: compile(EDGE), rich: compile(RICH)};
    src = texture(gl.NEAREST); big = texture(gl.LINEAR); fbo = gl.createFramebuffer();
    gl.bindVertexArray(gl.createVertexArray());
    gl.disable(gl.BLEND); W = H = 0; lost = false;
  }
  const opts = {alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance'};
  try { gl = canvas.getContext('webgl2', opts); if (gl) init(); }
  catch (e) { console.warn('WebGL unavailable:', e.message); prog = null; }
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); lost = true; });
  canvas.addEventListener('webglcontextrestored', () => { try { init(); } catch {} });

  let cx = null, img = null;
  function plain(px, w, h) { // no WebGL 2
    cx ||= canvas.getContext('2d', {alpha: false});
    if (!cx) return;
    if (canvas.width !== w || canvas.height !== h || !img) { canvas.width = w; canvas.height = h; img = cx.createImageData(w, h); }
    img.data.set(px); for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
    cx.putImageData(img, 0, 0);
  }
  function pass(pr, tex, w, h, ow, oh, target) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.viewport(0, 0, ow, oh);
    gl.useProgram(pr.p); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform2f(pr.size, w, h); gl.uniform2f(pr.out, ow, oh);
    if (pr.flip) gl.uniform1f(pr.flip, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  return {
    get fancy() { return !!gl && !!prog; },
    // cssW and dpr say how big the picture is on screen
    draw(px, w, h, mode, cssW, cssH, dpr) {
      if (!gl) return plain(px, w, h);
      if (!prog || lost) return;
      const hd = mode !== 'original';
      const k = hd ? Math.min(dpr, 1536 / cssW) : 1;
      const cw = hd ? Math.round(cssW * k) : w, ch = hd ? Math.round(cssH * k) : h;
      if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
      gl.bindTexture(gl.TEXTURE_2D, src);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
      if (!hd) return pass(prog.copy, src, w, h, cw, ch, null);
      const bw = 1024, bh = Math.round(h * 1024 / 256);
      if (W !== bw || H !== bh) {
        W = bw; H = bh;
        gl.bindTexture(gl.TEXTURE_2D, big);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, big, 0);
      }
      pass(prog.edge, src, w, h, W, H, fbo);
      pass(mode === 'enhanced' ? prog.rich : prog.copy, big, w, h, cw, ch, null);
    },
  };
}
