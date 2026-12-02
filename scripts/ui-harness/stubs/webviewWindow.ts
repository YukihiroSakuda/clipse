// Minimal stand-in for @tauri-apps/api/webviewWindow. The route is chosen by
// `?w=<label>`, which is exactly what App.tsx branches on at runtime.
const label = new URLSearchParams(location.search).get('w') || 'main'
const noop = async () => {}
export function getCurrentWebviewWindow() {
  return {
    label,
    listen: async () => noop,
    emit: noop, hide: noop, show: noop, close: noop, destroy: noop,
    minimize: noop, unminimize: noop, maximize: noop, setFocus: noop,
    setSize: noop, setPosition: noop, center: noop, setTitle: noop,
    isMaximized: async () => false,
    onCloseRequested: async () => noop,
    outerPosition: async () => ({ x: 0, y: 0 }),
    // The overlay derives every physical coordinate from these two, so they
    // have to answer with the viewport it was actually opened at.
    outerSize: async () => ({ width: window.innerWidth, height: window.innerHeight }),
    innerSize: async () => ({ width: window.innerWidth, height: window.innerHeight }),
    scaleFactor: async () => 1,
    startDragging: noop,
    onResized: async () => noop,
    onMoved: async () => noop,
    onFocusChanged: async () => noop,
  }
}
