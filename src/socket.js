import { io } from 'socket.io-client';

const URL = '/'; // Utilizará el proxy de Vite

export const socket = io(URL, {
  autoConnect: true,
  reconnection: true,
});

export const unirseTenantGlobal = (rif) => {
  if (rif) {
    socket.emit('unirse_tenant', rif);
  }
};
