// 偽 canvas 環境(unit テスト共用)。
//
// - 関数コンストラクタの偽 OffscreenCanvas / document.createElement を globalThis へ一時注入する
// - canvas の width / height 代入では context state を初期化する(実 canvas の resize 挙動)
// - fillText / strokeText の呼び出しを記録し、テスト側が drawCalls() で検査する

const defaultContextProps = () => ({
  imageSmoothingQuality: "low",
  textAlign: "start",
  textBaseline: "alphabetic",
  fillStyle: "#000",
  strokeStyle: "#000",
  lineWidth: 1,
  lineCap: "butt",
  lineJoin: "miter",
  miterLimit: 10,
  lineDashOffset: 0,
  lineDash: [],
  shadowColor: "rgba(0, 0, 0, 0)",
  shadowBlur: 0,
  shadowOffsetX: 0,
  shadowOffsetY: 0,
  globalAlpha: 1,
  globalCompositeOperation: "source-over",
  filter: "none",
  imageSmoothingEnabled: true,
  direction: "inherit",
  fontKerning: "auto",
  fontStretch: "normal",
  fontVariantCaps: "normal",
  textRendering: "auto",
  letterSpacing: "0px",
  wordSpacing: "0px",
});

export const makeFakeCanvasEnv = ({
  inkTop = 10,
  inkBottom = 20,
  failImageData = false,
  strictFont = false,
  singleton = false,
  nanMeasure = false,
} = {}) => {
  const canvases = [];
  const snapshots = new WeakMap();
  let getImageDataCalls = 0;
  let createCount = 0;
  let shared = null;
  let failExamFill = false;

  const makeCanvas = (initialWidth, initialHeight) => {
    const state = {
      width: initialWidth,
      height: initialHeight,
      calls: [],
      measureFonts: [],
      getContextCalls: [],
    };
    let fontValue = "10px sans-serif";
    const ctx = {
      ...defaultContextProps(),
      measureText(text) {
        state.measureFonts.push(this.font);
        const match = /([\d.]+)px/.exec(this.font);
        const fontSize = match ? Number(match[1]) : 10;
        return { width: nanMeasure ? NaN : String(text).length * fontSize * 0.5 };
      },
      fillText(text, x, y, maxWidth) {
        if (failExamFill && canvases[0] === canvas) { throw new Error("exam fillText is unavailable") }
        const call = {
          op: "fill",
          text,
          x,
          y,
          maxWidth,
          font: this.font,
          textAlign: this.textAlign,
          textBaseline: this.textBaseline,
          fillStyle: this.fillStyle,
          globalAlpha: this.globalAlpha,
          shadowOffsetX: this.shadowOffsetX,
          shadowOffsetY: this.shadowOffsetY,
          shadowBlur: this.shadowBlur,
          letterSpacing: this.letterSpacing,
          filter: this.filter,
          globalCompositeOperation: this.globalCompositeOperation,
          imageSmoothingEnabled: this.imageSmoothingEnabled,
          imageSmoothingQuality: this.imageSmoothingQuality,
        };
        state.calls.push(call);
      },
      strokeText(text, x, y, maxWidth) {
        if (failExamFill && canvases[0] === canvas) { throw new Error("exam fillText is unavailable") }
        const call = {
          op: "stroke",
          text,
          x,
          y,
          maxWidth,
          font: this.font,
          textAlign: this.textAlign,
          textBaseline: this.textBaseline,
          strokeStyle: this.strokeStyle,
          lineWidth: this.lineWidth,
          globalAlpha: this.globalAlpha,
          shadowOffsetX: this.shadowOffsetX,
          shadowOffsetY: this.shadowOffsetY,
          shadowBlur: this.shadowBlur,
          letterSpacing: this.letterSpacing,
          filter: this.filter,
          globalCompositeOperation: this.globalCompositeOperation,
          imageSmoothingEnabled: this.imageSmoothingEnabled,
          imageSmoothingQuality: this.imageSmoothingQuality,
        };
        state.calls.push(call);
      },
      clearRect(x, y, width, height) {
        state.calls.push({ op: "clearRect", x, y, width, height });
      },
      save() {
        const props = defaultContextProps();
        for (const key of Object.keys(props)) { props[key] = ctx[key] }
        props.font = ctx.font;
        const stack = snapshots.get(ctx) ?? [];
        stack.push(props);
        snapshots.set(ctx, stack);
        state.calls.push({ op: "save" });
      },
      restore() {
        const stack = snapshots.get(ctx) ?? [];
        const props = stack.pop();
        if (props) { Object.assign(ctx, props) }
        state.calls.push({ op: "restore" });
      },
      setLineDash(value) { ctx.lineDash = [...value] },
      getImageData(x, y, width, height) {
        getImageDataCalls += 1;
        if (failImageData) { throw new Error("getImageData is unavailable") }
        const data = new Uint8ClampedArray(width * height * 4);
        const firstRow = 1 + inkTop;
        const lastRow = height - 2 - inkBottom;
        for (let row = Math.max(0, firstRow); row <= Math.min(height - 1, lastRow); row += 1) {
          for (let col = 0; col < width; col += 1) {
            data[(row * width + col) * 4 + 3] = 255;
          }
        }
        return { width, height, data };
      },
    };

    Object.defineProperty(ctx, "font", {
      get: () => fontValue,
      set: (value) => {
        if (!strictFont || !value.includes("pxpx")) { fontValue = value }
      },
    });

    const resetProps = () => {
      Object.assign(ctx, defaultContextProps());
      ctx.font = "10px sans-serif";
      ctx.lineDash = [];
    };

    const canvas = {};
    Object.defineProperties(canvas, {
      width: {
        get: () => state.width,
        set: (value) => {
          state.width = value;
          resetProps();
          state.calls.push({ op: "resize", width: value, height: state.height });
        },
      },
      height: {
        get: () => state.height,
        set: (value) => {
          state.height = value;
          resetProps();
          state.calls.push({ op: "resize", width: state.width, height: value });
        },
      },
    });
    canvas.getContext = (type, attributes) => {
      state.getContextCalls.push({ type, attributes });
      return type === "2d" ? ctx : null;
    };
    canvas.__state = state;
    canvas.__ctx = ctx;
    canvas.__calls = state.calls;
    canvas.__getContextCalls = state.getContextCalls;
    canvas.__resetLog = () => {
      state.calls.length = 0;
      state.measureFonts.length = 0;
      state.getContextCalls.length = 0;
    };
    canvases.push(canvas);
    return canvas;
  };

  const FakeOffscreenCanvas = function FakeOffscreenCanvas(width, height) {
    createCount += 1;
    if (singleton) {
      if (shared === null) { shared = makeCanvas(width, height) }
      return shared;
    }
    return makeCanvas(width, height);
  };

  const FakeDocument = {
    createElement: (tag) => {
      if (tag !== "canvas") { throw new Error(`unexpected element: ${tag}`) }
      return makeCanvas(0, 0);
    },
  };

  return {
    FakeOffscreenCanvas,
    FakeDocument,
    canvases,
    create: makeCanvas,
    getCreateCount: () => createCount,
    getImageDataCalls: () => getImageDataCalls,
    resetImageDataCalls: () => { getImageDataCalls = 0 },
    setFailExamFill: (value) => { failExamFill = value },
    clearLogs: () => {
      for (const canvas of canvases) { canvas.__resetLog() }
    },
  };
};

export const withGlobals = async (values, fn) => {
  const originals = new Map();
  for (const [key, value] of Object.entries(values)) {
    originals.set(key, {
      has: Object.prototype.hasOwnProperty.call(globalThis, key),
      value: globalThis[key],
    });
    if (value === undefined) { delete globalThis[key] }
    else { globalThis[key] = value }
  }
  try {
    return await fn();
  } finally {
    for (const [key, original] of originals) {
      if (original.has) { globalThis[key] = original.value }
      else { delete globalThis[key] }
    }
  }
};

export const withFakeCanvas = (options, fn) => {
  const env = makeFakeCanvasEnv(options);
  return withGlobals(
    { OffscreenCanvas: env.FakeOffscreenCanvas, document: env.FakeDocument },
    () => fn(env),
  );
};

export const drawCalls = (canvas) => canvas.__calls.filter((call) => call.op === "fill" || call.op === "stroke");
