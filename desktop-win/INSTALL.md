# Installing CloneX

CloneX finds duplicate pictures and sorts them into classes. Everything runs on your own computer. Nothing is uploaded.

## Windows 10 / 11 (64-bit)

**The Windows installer is not digitally signed yet.** We do not have a code-signing certificate, so Windows does not know who made it. This is expected, and it does not mean the file is damaged. Please check the checksum (below) before you run it.

1. Download `CloneX-<version>-windows-x64.exe` and `SHA256SUMS.txt` from the Releases page.
2. Check the file (recommended). Open PowerShell in the download folder and run:
   ```powershell
   Get-FileHash .\CloneX-<version>-windows-x64.exe -Algorithm SHA256
   ```
   The long code it prints must be the same as the line for that file in `SHA256SUMS.txt`. If it is different, do not run the file.
3. Double-click the installer. Windows may show **"Windows protected your PC"** (SmartScreen) and a publisher of **"Unknown publisher"**. This is because the file is unsigned.
   If you checked the checksum and trust the download, click **More info**, then **Run anyway**.
4. Choose where to install, click **Install**, and start CloneX from the Start menu or the desktop shortcut.

No installation option: download `CloneX-<version>-windows-x64.zip`, unzip it, and run `CloneX.exe`.

Please leave Windows Defender and SmartScreen switched on. You never need to turn them off for CloneX.

To remove CloneX: Settings > Apps > CloneX > Uninstall. Your settings stay in `%APPDATA%\CloneX` unless you delete that folder.

## Linux (Ubuntu, Debian and others, 64-bit)

### AppImage (any distribution)
```bash
sha256sum -c SHA256SUMS.txt --ignore-missing
chmod +x CloneX-<version>-linux-x64.AppImage
./CloneX-<version>-linux-x64.AppImage
```
If it does not start, install FUSE 2: `sudo apt install libfuse2`.

### .deb (Ubuntu 22.04+, Debian 12+)
```bash
sha256sum -c SHA256SUMS.txt --ignore-missing
sudo apt install ./CloneX-<version>-linux-x64.deb
```
Then start **CloneX** from the application menu. Remove it with `sudo apt remove clonex`.

## Privacy

* The program only listens on `127.0.0.1` (this computer). Other computers on your network cannot reach it.
* You choose the folders. CloneX never deletes a file by itself. "Delete" moves files to the Trash and can be undone.
* The AI class suggestions of the website version are not part of the desktop app.
