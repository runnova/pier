# Pier
Let's you send huge files over WebRTC using peer-to-peer via multiple methods of signaling.

## Stack
- VFS: Runnova VFS
- UI components: Microsoft Fluent UI
- Virtual DOM: preact.js
- Build tool: vite

## streamed reading and writing
In regular browsers like chrome and edge, Pier uses the in-built blob.slice method to read file chunks without loading the whole file to javascript memory and the File System Access API is used to stream the recieved chunks directly onto a selected file.

## fallback virtual assembly
Pier uses the Runnova OPFS vfs to assemble the received file chunks directly on the browser itself without using the javascript memory (for example, by using a blob). The incoming chunks are written to a file in the virtual file system and is then later downloaded to the user's filesystem from the vfs.
This is only a fallback on certain browsers (like safari and firefox) where the File System Access API is not implemented.

## backpressure and transmission control
Pier uses pause and resume commands to control the speed of the transfer according to the write speed to the disk (or the vfs). These commands are also used explicitly by the pause and resume buttons in the UI.

## signaling 
Manual JSON signaling and PeerServer (PeerJS 0) are two available signaling methods. Detailed steps for connection are displayed in the app itself.

## contacts
Once a browser is connected via Peer signaling, its added to a virtual contacts folder in the VFS. These contacts are displayed prominently and can help reestablish connections very quickly after reload.
