export const currentMonitor = async () => ({ position: { x: 0, y: 0 }, size: { width: 1920, height: 1080 }, scaleFactor: 1, name: 'HARNESS' })
export const availableMonitors = async () => [await currentMonitor()]
