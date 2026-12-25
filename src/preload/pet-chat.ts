import { contextBridge, ipcRenderer } from 'electron'
import type { ChatMemory, PetChatBridge } from '../shared/pets/pet-chat'
let memory: ChatMemory | undefined
let collapsed = false
let watching: string | undefined
ipcRenderer.on('pet-chat:collapse', () => {
  collapsed = true
  if (memory) {
    ipcRenderer.send('pet-chat:memory', memory)
  }
})
contextBridge.exposeInMainWorld('petChat', {
  remember(value) {
    memory = value
    if (collapsed) {
      ipcRenderer.send('pet-chat:memory', memory)
    }
  },
  listen(fn) {
    ipcRenderer.on('pet-chat:data', (_, data) => {
      if (collapsed && watching) {
        ipcRenderer.send('pet-chat:action', 'watch', watching)
      }
      collapsed = false
      fn(data)
    })
    ipcRenderer.send('pet-chat:action', 'ready')
  },
  send: (reply) => ipcRenderer.invoke('pet-chat:send', reply),
  action: (name, value) => {
    if (name === 'watch' && typeof value === 'string') {
      watching = value
    }
    ipcRenderer.send('pet-chat:action', name, value)
  }
} satisfies PetChatBridge)
