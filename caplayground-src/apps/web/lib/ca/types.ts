import { CAEmitterCell } from "@/components/editor/emitter/emitter";
import { Filter } from "../filters";

export type Vec2 = { x: number; y: number };
export type Size = { w: number; h: number };

export type CAProject = {
  id: string;
  name: string;
  width: number;
  height: number;
  background?: string;
  // Flip Geometry for the root layer (0 = bottom-left origin, 1 = top-left origin)
  geometryFlipped?: 0 | 1;
  // 横竖屏同时编辑：一个工程两画布，当前方向和是否已开双方向。
  dualOrientation?: boolean;
  activeOrientation?: 'portrait' | 'landscape';
};


export type LayerBase = {
  id: string;
  name: string;
  children?: AnyLayer[];
  position: Vec2;
  zPosition?: number;
  size: Size;
  scale?: number;
  // 非等比缩放（transform scale(x,y) 里 x≠y，或 scale.x/scale.y 动画）：
  // 只存 scale 会把纵向压扁/拉长丢掉（落雪云回弹 scale.y 导出丢失定案）。
  scaleX?: number;
  scaleY?: number;
  // 内容图像素倍率（contentsScale）：图层内容图的像素是点尺寸的几倍。
  // 视频帧清晰度：标准 1 倍存画布像素、高清 3 倍存 3 倍像素；导出时写进 CAML
  //（关羽包同款：视频图层 bounds 390×844 点、帧图 1170×2532、contentsScale=3），
  // 系统按这个倍率取图，3 倍帧才不会被当成 1 倍图。没有就不写（老行为）。
  contentsScale?: number;
  // 内容图在图层框里怎么摆（contentsGravity）：resizeAspectFill 是按比例
  // 裁切铺满框、resizeAspect 是按比例完整放进框、resize 是拉伸填满框，
  // 其余是贴边/居中不缩放。导入时原样读回，画布按它画、导出原样写回；
  // 没写就不存，画布走老行为（铺满画布的图 cover、其余 fill）。
  contentsGravity?: string;
  // 只显示内容图的一部分（contentsRect，单位坐标 x/y/w/h）：导入读回、
  // 画布按它裁、导出原样写回。没写就不存。
  contentsRect?: { x: number; y: number; w: number; h: number };
  speed?: number;
  // 图层本地时间偏移（秒）：Core Animation 里 timeOffset 会让这层
  // 及其子树的动画按这个时间点定格/ scrub。旧格式包靠切状态时
  // 动画 timeOffset（比如锁屏 1 → 解锁 2）来推开箱动作；平时没有就不用。
  timeOffset?: number;
  // 图层默认动作（<actions>）：timeOffset 被改时播哪条动画。
  // 一键开花的时间轴（bloomTimeline/skyTimeline）靠它：解锁切状态改
  // timeOffset 0→2，靠这条 CABasicAnimation 在 2 秒里刷过去；
  // 没有它，状态一切 timeOffset 就瞬间跳变、开花没有过程。
  actions?: LayerAction[];
  opacity?: number;
  rotation?: number;
  rotationX?: number;
  rotationY?: number;
  backgroundColor?: string;
  backgroundOpacity?: number;
  borderColor?: string;
  borderWidth?: number;
  cornerRadius?: number;
  visible?: boolean;
  // Anchor point in unit coordinates (0..1). Default is { x: 0.5, y: 0.5 }.
  anchorPoint?: { x: number; y: number };
  // Flip Geometry for this layer and its sublayers (0 = bottom-left origin, 1 = top-left origin)
  geometryFlipped?: 0 | 1;
  // Clip contents for sublayers to this layer's bounds (0 = off, 1 = on)
  masksToBounds?: 0 | 1;
  // 一滑就透明：打开后，这层及其子图层的不透明度 scrub 改成时间轴一开始就掉完
  //（keyTimes [0, 秒数/动画时长]、值 [1, 0]），手指刚一动就透明，
  // 回锁到最后同样长的时间才重新出现；关掉恢复原来的关键帧。
  // 9143 瞬间透明版同款做法，编辑器里点一下就能设，不用手工打包。
  instantFade?: boolean;
  // 特效带上滑进度：特效根图层打开后变时间轴（speed 0 + timeOffset 覆盖），
  // 特效动画跟着手指上滑走、不自己循环；关掉恢复循环播。
  fxProgress?: boolean;
  // 静止浮动外壳标记：这层是给 idleRootFor 那层包的浮动外壳（浮动动画
  // 挂外壳上，图层本身不动）。导出时不写，项目里跟着图层存。
  idleRootFor?: string;
  // 一滑就透明的透明时长（秒），默认 0.1；回锁重新出现的时间跟着它走。
  instantFadeSeconds?: number;
  // 一滑就透明给这层补的时间轴（这层不在 morphTimeline 这类时间轴里时才加）：
  // 打开时把这层改成 speed 0 + timeOffset 0 的时间轴，解锁 scrub 才推得动
  // 它自己的不透明度动画；关掉时按下面那份原件恢复。
  instantFadeTimelineAdded?: boolean;
  // 补时间轴之前这层原来的 speed/timeOffset/actions，关掉时恢复。
  // 导出时不写（序列化只读已知字段），项目里跟着图层一起存。
  instantFadeOrigTimeline?: {
    speed?: number;
    timeOffset?: number;
    actions?: LayerAction[];
  };
  // 跳跃动画：选个图层点「跳跃动画」加上，跟上滑进度蹲蓄力、蹦、落地回弹。
  // 这层不在别的时间轴里时，跳跃给它补自己的时间轴（speed 0 + timeOffset
  // 覆盖），去掉跳跃时按下面那份原件恢复；已经在时间轴里就只加关键帧。
  jumpTimelineAdded?: boolean;
  jumpOrigTimeline?: {
    speed?: number;
    timeOffset?: number;
    actions?: LayerAction[];
  };
  // 跳跃参数（检查器动画页里调）：跳高/方向/落点/压扁/回弹/空中大小/
  // 旋转/空中透明度/时长/跟进度或循环。形状跟 lib/jump.ts 的 JumpSettings
  // 一致，这里内联写一份免得 types 和 jump 互相 import。
  jumpSettings?: {
    height: number;
    direction: "up" | "left" | "right";
    landX: number;
    landY: number;
    squash: number;
    rebound: number;
    size?: number;
    rotation: number;
    opacity: number;
    duration: number;
    mode: "progress" | "loop";
  };
  // 一键深景：变换层上存参数/原图/深度图文件名，检查器滑杆靠它重生成。
  depthSettings?: { layers: number; nearAmp: number; midAmp: number; farAmp: number; cut: number; edge: number; stretch: number };
  depthSource?: string;
  depthMap?: string;
  // 参数是导入旧包时按视差表反推的（切层/边缘/拉伸是默认值、不是原值），界面要明说。
  depthRecovered?: boolean;
  // 横竖各记一套摆放（位置大小旋转缩放），图层内容共享。
  orientationLayout?: Partial<Record<'portrait'|'landscape', { position: Vec2; size: Size; rotation?: number; scale?: number; scaleX?: number; scaleY?: number }>>;
  animations?: Animations;
  blendMode?: string;
  filters?: Filter[];
};

export type BasicLayer = LayerBase & {
  type: 'basic';
};

export type ImageLayer = LayerBase & {
  type: 'image';
  src: string;
  fit?: 'cover' | 'contain' | 'fill' | 'none';
  // iPad 版图片（双尺寸导出用）：只存文件名，跟 src 一样存在共享 assets/ 里；
  // 填了它，导出时会多出一套 iPad 尺寸（820×1180）的版本，用这张图。
  ipadSrc?: string;
  // 多尺寸壁纸 v1：每套尺寸一张图的图槽，按尺寸 id 存文件名（见 lib/dual-size-export 的 VariantId）；
  // 哪套没填就自动用手机那张图。老的 ipadSrc 继续认，就是 iPad 竖屏那套。
  variantSrc?: Partial<Record<string, string>>;
};

export type TextLayer = LayerBase & {
  type: 'text';
  text: string;
  fontFamily?: string;
  fontSize?: number;
  color?: string;
  // Horizontal alignment. Backwards-compatible with prior implementation.
  align?: 'left' | 'center' | 'right' | 'justified';
  // When 1, text is wrapped within the bounds width. When 0, no wrapping.
  wrapped?: 0 | 1;
};

export type ShapeKind = 'rect' | 'circle' | 'rounded-rect';
export type ShapeLayer = LayerBase & {
  type: 'shape';
  shape: ShapeKind;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  radius?: number;
};

export enum SyncStateFrameMode {
  BEGINNING = 'beginning',
  END = 'end'
}
export type VideoLayer = LayerBase & {
  type: 'video';
  frameCount: number;
  fps?: number;
  duration?: number;
  autoReverses?: boolean;
  framePrefix?: string;
  frameExtension?: string;
  // 显式帧文件清单（一键压缩合并重复帧/改名后写）：有它就按清单找帧，
  // 帧数不变、重复帧改指同一份文件；没有就按前缀+序号+后缀拼（老行为）。
  frameFiles?: string[];
  calculationMode?: 'linear' | 'discrete';
  currentFrameIndex?: number;
  syncWWithState?: boolean;
  // 自动抽帧转图层：帧是子图层（和锁屏同步同一套帧子图层），每帧挂循环
  // 透明度动画轮流显示，桌面（Unlock）也能循环播，不靠视频 contents。
  frameLoop?: boolean;
  syncStateFrameMode?: {
    Locked?: SyncStateFrameMode;
    Unlock?: SyncStateFrameMode;
    Sleep?: SyncStateFrameMode;
  };
};

export type EmitterLayer = LayerBase & {
  type: 'emitter';
  emitterPosition: Vec2;
  emitterSize: Size;
  emitterShape: 'point' | 'line' | 'rectangle' | 'cuboid' | 'circle' | 'sphere';
  emitterMode: 'volume' | 'outline' | 'surface';
  emitterCells: CAEmitterCell[];
  renderMode: 'unordered' | 'additive';
};

export type TransformLayer = LayerBase & {
  type: 'transform';
  perspective?: number;
};

export type GradientColor = {
  color: string;
  opacity: number;
};

export type GradientLayer = LayerBase & {
  type: 'gradient';
  gradientType: 'axial' | 'radial' | 'conic';
  startPoint: { x: number; y: number };
  endPoint: { x: number; y: number };
  colors: GradientColor[];
};

export type ReplicatorLayer = LayerBase & {
  type: 'replicator';
  instanceCount?: number;
  instanceTranslation?: { x: number; y: number; z: number };
  instanceRotation?: number;
  instanceDelay?: number;
  perspective?: number;
};

export type LiquidGlassLayer = LayerBase & {
  type: 'liquidGlass';
};

export type AnyLayer =
  BasicLayer |
  ImageLayer |
  TextLayer |
  ShapeLayer |
  VideoLayer |
  GradientLayer |
  EmitterLayer |
  TransformLayer |
  ReplicatorLayer |
  LiquidGlassLayer;

export type CAAsset = {
  path: string;
  data: Blob | ArrayBuffer | string;
};

export type CAStateOverride = {
  targetId: string;
  keyPath: string;
  value: string | number;
};

export type CAStateOverrides = Record<string, CAStateOverride[]>;

export type CAStateTransitionAnim = {
  type: 'CASpringAnimation' | string;
  damping?: number;
  mass?: number;
  stiffness?: number;
  velocity?: number;
  duration?: number;
  fillMode?: string;
  keyPath?: string;
  // 切换动画播完摘不摘：1 = 播完摘掉、靠目标态的模型值留住（开花时间轴
  // timeOffset 0→2 就靠它，摘掉后 timeOffset=2 留在 Unlock 态里）；
  // 0 = 播完留着。不写时不输出（老行为不变）。
  removedOnCompletion?: 0 | 1;
  // 关键帧值（CAKeyframeAnimation 的 <values>，比如缩放 0.001→0.681）和时间点（<keyTimes>）。
  // 之前解析时没读这部分，所以切换动画（兰叶花开那种开花、长大）播不出来。
  values?: unknown[];
  keyTimes?: number[];
  // 基础动画（CABasicAnimation）的起止值，比如 timeOffset 从 1 到 2。
  // 比奇堡的开箱就靠它：不读的话切锁屏/解锁时 timeOffset 永远算不出来。
  fromValue?: number;
  toValue?: number;
};

export type CAStateTransitionElement = {
  targetId: string;
  keyPath: string;
  animation?: CAStateTransitionAnim;
};
export type CAStateTransition = {
  fromState: string;
  toState: string;
  elements: CAStateTransitionElement[];
};

export type CAStateTransitions = CAStateTransition[];

export type GyroParallaxDictionary = {
  axis: 'x' | 'y';
  image: string; // always null
  keyPath: KeyPath;
  layerName: string;
  mapMaxTo: number;
  mapMinTo: number;
  title: string;
  view: string;
};

export type CAProjectBundle = {
  project: CAProject;
  root: AnyLayer;
  assets?: Record<string, CAAsset>;
  states?: string[];
  stateOverrides?: CAStateOverrides;
  stateTransitions?: CAStateTransitions;
  wallpaperParallaxGroups?: GyroParallaxDictionary[];
  // 导入时的原始文件字节留底（.ca 包存成 original.ca），导出侧不拿它直通。
  originalBytes?: ArrayBuffer;
};

export type KeyPath =
  | 'position'
  | 'position.x'
  | 'position.y'
  | 'transform.translation.x'
  | 'transform.translation.y'
  | 'transform.rotation.x'
  | 'transform.rotation.y'
  | 'transform.rotation.z'
  | 'transform.scale'
  | 'transform.scale.xy'
  | 'transform.scale.x'
  | 'transform.scale.y'
  | 'opacity'
  | 'bounds'
  | 'anchorPoint.x'
  | 'anchorPoint.y'
  | 'colors'
  | 'backgroundColor'
  | 'contentsRect.origin.x'
  | 'contentsRect.origin.y';

export type Animations = Array<Animation>;

export type CalculationMode = 'linear' | 'discrete';
export type TimingFunction = 'linear' | 'easeIn' | 'easeOut' | 'easeInEaseOut';

// 图层默认动作（序列化成 <actions> 下的子元素）：目前只用 timeOffset
// 那一种（开花时间轴）。元素名就是 keyPath（和 9140 包里的写法一致）。
export type LayerAction = {
  type: 'CABasicAnimation';
  keyPath: 'timeOffset';
  duration: number;
  fillMode?: string;
  removedOnCompletion?: 0 | 1;
};

export type ColorsKeyframeValue = GradientColor[];

export type Animation = {
  enabled?: boolean;
  keyPath: KeyPath;
  autoreverses?: 0 | 1;
  values?: Array<Vec2 | Size | number | string | ColorsKeyframeValue>;
  keyTimes?: number[];
  durationSeconds?: number;
  infinite?: 0 | 1;
  repeatDurationSeconds?: number;
  speed?: number;
  calculationMode?: CalculationMode;
  timingFunction?: TimingFunction;
  // 动画在父图层时间里的开始时间（秒）。有的包用它错开动画
  //（比如 beginTime=1.84 的那层在时间轴 1.84 秒才开始）；
  // 9138 的花苞是用 keyTimes 错开的，beginTime 都是 0。没写就是 0。
  beginTimeSeconds?: number;
  // 动画首尾之外的填充：'both' 表示开始前显示首帧、结束后留住末帧。
  // 9138 的花苞 scrub 靠它在锁屏（时间轴 0）时显示缩放 0，缺了锁屏就开花。
  fillMode?: string;
  // 一滑就透明存的原始关键帧：打开开关时把原来的 keyTimes/values 存这里，
  // 关掉时恢复。导出时不写（序列化只读已知字段），项目里跟着图层一起存。
  instantFadeOrig?: {
    keyTimes?: number[];
    values?: Array<Vec2 | Size | number | string | ColorsKeyframeValue>;
  };
  // 一滑就透明补的不透明度动画：这层原来没有 opacity scrub 时补的，
  // 关掉时删掉（只删补的这一条，不动原来就有的）。
  instantFadeAdded?: boolean;
  // 静止浮动预设动画标记（动画页里加的上下/左右循环）：导出时不写，
  // 项目里跟着图层存，动画页靠它认出哪条是浮动、改方向/幅度/时长。
  idleMotion?: boolean;
  // 跳跃动画预设关键帧标记（图层面板「跳跃动画」加的上下/缩放/倾斜三条）：
  // 导出时不写，项目里跟着图层存，再点一次按钮靠它认出并去掉。
  jumpMotion?: boolean;
};
