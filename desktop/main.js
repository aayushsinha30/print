const { app, BrowserWindow } = require("electron");
const path = require("path");
function create(){
  const win = new BrowserWindow({ width: 1480, height: 980, minWidth: 1100, minHeight: 760, webPreferences: { contextIsolation: true } });
  win.loadFile(path.join(__dirname, "src", "renderer.html"));
}
app.whenReady().then(create);
app.on("window-all-closed", ()=> { if(process.platform !== "darwin") app.quit(); });
