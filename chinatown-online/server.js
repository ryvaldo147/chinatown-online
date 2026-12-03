const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

const YEARS = [1965, 1966, 1967, 1968, 1969, 1970];
const PLAYER_COLORS = ['#ef4444', '#3b82f6', '#10b981', '#f59e0b', '#a855f7'];

const BUSINESS_TYPES = [
  { id: 'florist', name: 'Florist', maxSize: 3, payout: { 1: 10, 2: 25, 3: 50 } },
  { id: 'photo', name: 'Photo Studio', maxSize: 3, payout: { 1: 10, 2: 25, 3: 50 } },
  { id: 'tea', name: 'Tea House', maxSize: 3, payout: { 1: 10, 2: 25, 3: 50 } },
  { id: 'video', name: 'Video Store', maxSize: 3, payout: { 1: 10, 2: 25, 3: 50 } },
  { id: 'dimsum', name: 'Dim Sum', maxSize: 4, payout: { 1: 15, 2: 35, 3: 60, 4: 90 } },
  { id: 'laundry', name: 'Laundromat', maxSize: 4, payout: { 1: 15, 2: 35, 3: 60, 4: 90 } },
  { id: 'takeout', name: 'Take Out', maxSize: 4, payout: { 1: 15, 2: 35, 3: 60, 4: 90 } },
  { id: 'fish', name: 'Tropical Fish', maxSize: 4, payout: { 1: 15, 2: 35, 3: 60, 4: 90 } },
  { id: 'jewelry', name: 'Jewelry', maxSize: 5, payout: { 1: 20, 2: 45, 3: 75, 4: 110, 5: 150 } },
  { id: 'seafood', name: 'Seafood', maxSize: 5, payout: { 1: 20, 2: 45, 3: 75, 4: 110, 5: 150 } },
  { id: 'tailor', name: 'Tailor', maxSize: 5, payout: { 1: 20, 2: 45, 3: 75, 4: 110, 5: 150 } },
  { id: 'factory', name: 'Factory', maxSize: 6, payout: { 1: 25, 2: 55, 3: 90, 4: 130, 5: 175, 6: 225 } }
];

const BLOCK_SIZES = [15, 14, 14, 14, 14, 14]; // Total 85 petak dalam 6 blok
const rooms = {};

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function createBoard() {
  const board = [];
  let id = 1;
  BLOCK_SIZES.forEach((size, idx) => {
    const blockId = idx + 1;
    for (let i = 0; i < size; i++) {
      board.push({
        id,
        blockId,
        indexInBlock: i,
        ownerId: null,
        tile: null
      });
      id++;
    }
  });
  return board;
}

function createTilePool() {
  const pool = [];
  BUSINESS_TYPES.forEach((biz) => {
    const count = biz.maxSize <= 3 ? 6 : biz.maxSize <= 4 ? 7 : biz.maxSize <= 5 ? 8 : 10;
    for (let i = 0; i < count; i++) {
      pool.push({
        uid: `${biz.id}-${i}-${Math.random().toString(36).slice(2, 7)}`,
        typeId: biz.id,
        name: biz.name,
        maxSize: biz.maxSize
      });
    }
  });
  return shuffle(pool);
}

function createInitialRoom(roomId) {
  return {
    roomId,
    phase: 'LOBBY', // LOBBY | DRAFT_CARDS | TRADING | PLACEMENT | PAYOUT | FINISHED
    roundIndex: 0,
    year: YEARS[0],
    players: [],
    board: createBoard(),
    deck: shuffle(Array.from({ length: 85 }, (_, i) => i + 1)),
    discardPile: [],
    tilePool: createTilePool(),
    readyPlayers: [],
    pendingTrade: null,
    logs: [`Room ${roomId} dibuat. Menunggu pemain bergabung (minimal 2 pemain).`]
  };
}

function startRound(room) {
  room.year = YEARS[room.roundIndex];
  room.readyPlayers = [];
  room.pendingTrade = null;

  const drawCount = room.players.length <= 3 ? 4 : 3;
  room.players.forEach((p) => {
    const drawn = [];
    for (let i = 0; i < drawCount; i++) {
      if (room.deck.length === 0 && room.discardPile.length > 0) {
        room.deck = shuffle(room.discardPile);
        room.discardPile = [];
      }
      if (room.deck.length > 0) drawn.push(room.deck.pop());
    }
    p.draftHand = drawn;
    p.keptCardId = null;

    const tileDraw = 2;
    for (let t = 0; t < tileDraw; t++) {
      if (room.tilePool.length > 0) {
        p.handTiles.push(room.tilePool.pop());
      }
    }
  });

  room.phase = 'DRAFT_CARDS';
  room.logs.unshift(`Ronde ${room.roundIndex + 1} (Tahun ${room.year}): Fase pilih 1 kartu properti.`);
}

function calculatePayouts(room) {
  const visited = new Set();
  const blockMap = new Map();
  room.board.forEach((cell) => blockMap.set(cell.id, cell));

  // Klaster dihitung berdasarkan petak bertetangga di blok yang sama milik pemilik yang sama & jenis toko sama
  const payoutsByPlayer = new Map();
  room.players.forEach((p) => payoutsByPlayer.set(p.id, 0));

  for (const cell of room.board) {
    if (!cell.tile || !cell.ownerId || visited.has(cell.id)) continue;

    const queue = [cell];
    const cluster = [];
    visited.add(cell.id);

    while (queue.length > 0) {
      const curr = queue.shift();
      cluster.push(curr);

      for (const candidate of room.board) {
        if (
          !visited.has(candidate.id) &&
          candidate.blockId === curr.blockId &&
          candidate.ownerId === curr.ownerId &&
          candidate.tile &&
          candidate.tile.typeId === curr.tile.typeId
        ) {
          // Kedekatan grid 3 kolom per blok
          const r1 = Math.floor(curr.indexInBlock / 3);
          const c1 = curr.indexInBlock % 3;
          const r2 = Math.floor(candidate.indexInBlock / 3);
          const c2 = candidate.indexInBlock % 3;
          if (Math.abs(r1 - r2) + Math.abs(c1 - c2) === 1) {
            visited.add(candidate.id);
            queue.push(candidate);
          }
        }
      }
    }

    const biz = BUSINESS_TYPES.find((b) => b.id === cell.tile.typeId);
    const effectiveSize = Math.min(cluster.length, biz.maxSize);
    const bonus = cluster.length >= biz.maxSize ? 25 : 0;
    const earned = (biz.payout[effectiveSize] || 10) + bonus;

    payoutsByPlayer.set(cell.ownerId, (payoutsByPlayer.get(cell.ownerId) || 0) + earned);
  }

  room.players.forEach((p) => {
    const amount = payoutsByPlayer.get(p.id) || 0;
    p.cash += amount;
    room.logs.unshift(`Pendapatan ${p.name}: +$${amount}k (Total: $${p.cash}k).`);
  });
}

function advancePhase(room) {
  if (room.phase === 'DRAFT_CARDS') {
    room.players.forEach((p) => {
      const chosen = p.keptCardId ?? p.draftHand[0];
      if (chosen) {
        const plot = room.board.find((c) => c.id === chosen);
        if (plot && !plot.ownerId) {
          plot.ownerId = p.id;
        }
        p.draftHand
          .filter((id) => id !== chosen)
          .forEach((discardedId) => room.discardPile.push(discardedId));
      }
      p.draftHand = [];
      p.keptCardId = null;
    });
    room.readyPlayers = [];
    room.phase = 'TRADING';
    room.logs.unshift(`Tahun ${room.year}: Fase Negosiasi & Barter dimulai.`);
  } else if (room.phase === 'TRADING') {
    room.pendingTrade = null;
    room.readyPlayers = [];
    room.phase = 'PLACEMENT';
    room.logs.unshift(`Tahun ${room.year}: Fase Penempatan Toko di petak milik sendiri.`);
  } else if (room.phase === 'PLACEMENT') {
    calculatePayouts(room);
    room.readyPlayers = [];
    if (room.roundIndex >= YEARS.length - 1) {
      room.phase = 'FINISHED';
      const sorted = [...room.players].sort((a, b) => b.cash - a.cash);
      room.logs.unshift(`Permainan selesai! Pemenang: ${sorted[0]?.name} ($${sorted[0]?.cash}k).`);
    } else {
      room.roundIndex += 1;
      startRound(room);
    }
  }
}

function broadcastRoom(roomId) {
  const room = rooms[roomId];
  if (!room) return;

  room.players.forEach((viewer) => {
    const safePlayers = room.players.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      cash: p.cash,
      draftHand: p.id === viewer.id ? p.draftHand : [],
      keptCardId: p.id === viewer.id ? p.keptCardId : null,
      handTiles: p.id === viewer.id ? p.handTiles : [],
      handTileCount: p.handTiles.length
    }));

    io.to(viewer.id).emit('game_state', {
      roomId: room.roomId,
      phase: room.phase,
      roundIndex: room.roundIndex,
      year: room.year,
      players: safePlayers,
      board: room.board,
      readyPlayers: room.readyPlayers,
      pendingTrade: room.pendingTrade,
      logs: room.logs.slice(0, 25),
      businessTypes: BUSINESS_TYPES
    });
  });
}

io.on('connection', (socket) => {
  socket.on('join_room', ({ roomId, playerName }) => {
    const cleanRoom = (roomId || 'CHINATOWN').trim().toUpperCase();
    const cleanName = (playerName || `Pemain ${socket.id.slice(0, 4)}`).trim();

    if (!rooms[cleanRoom]) {
      rooms[cleanRoom] = createInitialRoom(cleanRoom);
    }
    const room = rooms[cleanRoom];

    let existing = room.players.find((p) => p.id === socket.id);
    if (!existing && room.phase === 'LOBBY' && room.players.length < 5) {
      existing = {
        id: socket.id,
        name: cleanName,
        color: PLAYER_COLORS[room.players.length % PLAYER_COLORS.length],
        cash: 100,
        draftHand: [],
        keptCardId: null,
        handTiles: []
      };
      room.players.push(existing);
      room.logs.unshift(`${cleanName} bergabung ke room ${cleanRoom}.`);
    }

    socket.join(cleanRoom);
    broadcastRoom(cleanRoom);
  });

  socket.on('start_game', ({ roomId }) => {
    const room = rooms[roomId];
    if (!room || room.phase !== 'LOBBY' || room.players.length < 2) return;
    startRound(room);
    broadcastRoom(roomId);
  });

  socket.on('select_draft_card', ({ roomId, cardId }) => {
    const room = rooms[roomId];
    if (!room || room.phase !== 'DRAFT_CARDS') return;
    const player = room.players.find((p) => p.id === socket.id);
    if (!player || !player.draftHand.includes(cardId)) return;

    player.keptCardId = cardId;
    if (!room.readyPlayers.includes(socket.id)) {
      room.readyPlayers.push(socket.id);
    }

    if (room.readyPlayers.length === room.players.length) {
      advancePhase(room);
    }
    broadcastRoom(roomId);
  });

  socket.on('place_tile', ({ roomId, plotId, tileUid }) => {
    const room = rooms[roomId];
    if (!room || room.phase !== 'PLACEMENT') return;
    const player = room.players.find((p) => p.id === socket.id);
    const plot = room.board.find((c) => c.id === plotId);
    const tileIdx = player?.handTiles.findIndex((t) => t.uid === tileUid);

    if (player && plot && plot.ownerId === socket.id && !plot.tile && tileIdx !== -1) {
      const [placed] = player.handTiles.splice(tileIdx, 1);
      plot.tile = placed;
      room.logs.unshift(`${player.name} memasang toko ${placed.name} di petak #${plot.id}.`);
      broadcastRoom(roomId);
    }
  });

  socket.on('propose_trade', ({ roomId, targetId, offerCash, offerPlotIds, requestCash, requestPlotIds }) => {
    const room = rooms[roomId];
    if (!room || room.phase !== 'TRADING' || room.pendingTrade) return;
    const fromPlayer = room.players.find((p) => p.id === socket.id);
    const toPlayer = room.players.find((p) => p.id === targetId);
    if (!fromPlayer || !toPlayer || fromPlayer.id === toPlayer.id) return;

    const cOffer = Math.max(0, Number(offerCash) || 0);
    const cReq = Math.max(0, Number(requestCash) || 0);
    if (fromPlayer.cash < cOffer || toPlayer.cash < cReq) return;

    room.pendingTrade = {
      fromId: fromPlayer.id,
      fromName: fromPlayer.name,
      toId: toPlayer.id,
      toName: toPlayer.name,
      offerCash: cOffer,
      offerPlotIds: Array.isArray(offerPlotIds) ? offerPlotIds : [],
      requestCash: cReq,
      requestPlotIds: Array.isArray(requestPlotIds) ? requestPlotIds : []
    };
    room.logs.unshift(`${fromPlayer.name} mengirim tawaran barter ke ${toPlayer.name}.`);
    broadcastRoom(roomId);
  });

  socket.on('respond_trade', ({ roomId, accept }) => {
    const room = rooms[roomId];
    if (!room || !room.pendingTrade || room.pendingTrade.toId !== socket.id) return;

    const trade = room.pendingTrade;
    const fromPlayer = room.players.find((p) => p.id === trade.fromId);
    const toPlayer = room.players.find((p) => p.id === trade.toId);
    room.pendingTrade = null;

    if (accept && fromPlayer && toPlayer) {
      if (fromPlayer.cash >= trade.offerCash && toPlayer.cash >= trade.requestCash) {
        fromPlayer.cash = fromPlayer.cash - trade.offerCash + trade.requestCash;
        toPlayer.cash = toPlayer.cash - trade.requestCash + trade.offerCash;

        trade.offerPlotIds.forEach((pid) => {
          const cell = room.board.find((c) => c.id === pid && c.ownerId === fromPlayer.id);
          if (cell) cell.ownerId = toPlayer.id;
        });

        trade.requestPlotIds.forEach((pid) => {
          const cell = room.board.find((c) => c.id === pid && c.ownerId === toPlayer.id);
          if (cell) cell.ownerId = fromPlayer.id;
        });

        room.logs.unshift(`Barter antara ${fromPlayer.name} dan ${toPlayer.name} BERHASIL!`);
      }
    } else {
      room.logs.unshift(`Tawaran barter dari ${trade.fromName} ditolak.`);
    }

    broadcastRoom(roomId);
  });

  socket.on('next_phase_ready', ({ roomId }) => {
    const room = rooms[roomId];
    if (!room || !['TRADING', 'PLACEMENT'].includes(room.phase)) return;
    if (!room.readyPlayers.includes(socket.id)) {
      room.readyPlayers.push(socket.id);
    }
    if (room.readyPlayers.length === room.players.length) {
      advancePhase(room);
    }
    broadcastRoom(roomId);
  });

  socket.on('disconnect', () => {
    Object.values(rooms).forEach((room) => {
      const idx = room.players.findIndex((p) => p.id === socket.id);
      if (idx !== -1) {
        const left = room.players[idx];
        room.players.splice(idx, 1);
        room.logs.unshift(`${left.name} terputus dari room.`);
        broadcastRoom(room.roomId);
      }
    });
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Chinatown Online server running on port ${PORT}`));