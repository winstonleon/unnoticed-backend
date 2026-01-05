const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");
const mongoose = require("mongoose");
const WordPair = require("./models/WordPair"); // Asegúrate de tener este archivo creado

const app = express();
app.use(cors());
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "https://unnoticed-frontend.vercel.app", // Reemplaza con tu URL real de Vercel
    methods: ["GET", "POST"],
  },
});

// --- 1. CONEXIÓN A MONGODB (Indispensable) ---
mongoose
  .connect(
    "mongodb+srv://myAtlasDBUser:MiPassword123@myatlasclusteredu.culjcvs.mongodb.net/?appName=myAtlasClusterEDU"
  )
  .then(() => console.log("Conectado a la Base de Datos"))
  .catch((err) => console.error("Error de conexión:", err));

const rooms = {};

// --- 2. FUNCIÓN DE PROCESAMIENTO (Fuera para mayor orden) ---
function processResults(roomCode) {
  const room = rooms[roomCode];
  if (!room) return;
  const votes = room.votes;

  let maxVotes = 0;
  let candidates = [];

  for (const [id, count] of Object.entries(votes)) {
    if (count > maxVotes) {
      maxVotes = count;
      candidates = [id];
    } else if (count === maxVotes) {
      candidates.push(id);
    }
  }

  if (candidates.length > 1 || maxVotes === 0) {
    io.to(roomCode).emit("voting_result", { type: "draw" });
    room.status = "playing";
  } else {
    const eliminatedId = candidates[0];
    const eliminatedPlayer = room.players.find((p) => p.id === eliminatedId);

    if (eliminatedPlayer.role === "impostor") {
      io.to(roomCode).emit("voting_result", {
        type: "victory_innocents",
        eliminated: eliminatedPlayer.name,
      });
      room.status = "finished";
    } else {
      eliminatedPlayer.isAlive = false;
      const aliveInnocents = room.players.filter(
        (p) => p.role === "innocent" && p.isAlive !== false
      );
      if (aliveInnocents.length <= 1) {
        io.to(roomCode).emit("voting_result", {
          type: "victory_impostor",
          eliminated: eliminatedPlayer.name,
        });
        room.status = "finished";
      } else {
        io.to(roomCode).emit("voting_result", {
          type: "innocent_out",
          eliminated: eliminatedPlayer.name,
        });
        room.status = "playing";
      }
    }
  }
}

// --- 3. EVENTOS DE SOCKET ---
io.on("connection", (socket) => {
  socket.on("create_room", (data) => {
    const roomCode = Math.random().toString(36).substring(2, 6).toUpperCase();
    rooms[roomCode] = {
      host: socket.id,
      players: [
        {
          id: socket.id,
          name: data.playerName,
          role: null,
          word: null,
          isAlive: true,
        },
      ],
      category: data.category || "Cine",
      status: "waiting",
      votes: {},
      votedPlayers: new Set(),
    };
    socket.join(roomCode);
    socket.emit("room_created", {
      roomCode,
      players: rooms[roomCode].players,
      hostId: rooms[roomCode].host,
    });
  });

  socket.on("join_room", (data) => {
    const { roomCode, playerName } = data;
    const room = rooms[roomCode];

    if (room) {
      // 1. Verificar si el nombre ya existe (ignorando mayúsculas/minúsculas)
      const nameExists = room.players.some(
        (p) => p.name.toLowerCase() === playerName.toLowerCase()
      );

      if (nameExists) {
        // Enviamos un error específico al socket que intentó entrar
        socket.emit("error_message", "El nombre ya está en uso en esta sala.");
        return;
      }

      // 2. Si no existe, lo añadimos normalmente
      room.players.push({
        id: socket.id,
        name: playerName,
        role: null,
        word: null,
        isAlive: true,
      });

      socket.join(roomCode);
      io.to(roomCode).emit("room_update", {
        players: room.players,
        hostId: room.host,
      });
    } else {
      socket.emit("error_message", "La sala no existe.");
    }
  });

  socket.on("start_voting", (roomCode) => {
    const room = rooms[roomCode];
    if (room && room.host === socket.id) {
      room.status = "voting";
      room.votes = {};
      room.votedPlayers = new Set();
      io.to(roomCode).emit("voting_started");
    }
  });

  socket.on("submit_vote", ({ roomCode, targetId }) => {
    const room = rooms[roomCode];
    if (room && room.status === "voting" && !room.votedPlayers.has(socket.id)) {
      room.votedPlayers.add(socket.id);
      room.votes[targetId] = (room.votes[targetId] || 0) + 1;
      io.to(roomCode).emit("vote_received", {
        voterId: socket.id,
        totalVoted: room.votedPlayers.size,
      });
      if (room.votedPlayers.size === room.players.length) {
        processResults(roomCode);
      }
    }
  });

  socket.on("change_category", ({ roomCode, category }) => {
    const room = rooms[roomCode];
    if (room && room.host === socket.id) {
      room.category = category;
      io.to(roomCode).emit("category_updated", category);
    }
  });

  socket.on("start_game", async (roomCode) => {
    const room = rooms[roomCode];
    const count = await WordPair.countDocuments({ category: room.category });

    if (count === 0) {
      socket.emit(
        "error_message",
        `No hay palabras disponibles para la categoría: ${room.category}`
      );
      return;
    }

    if (!room || room.host !== socket.id) return;

    try {
      // Consulta a MongoDB
      const count = await WordPair.countDocuments({ category: room.category });
      const random = Math.floor(Math.random() * count);
      const pair = await WordPair.findOne({ category: room.category }).skip(
        random
      );

      if (!pair) return;

      const isReversed = Math.random() > 0.5;
      const mainWord = isReversed ? pair.p2 : pair.p1;
      const impostorWord = isReversed ? pair.p1 : pair.p2;
      const impostorIndex = Math.floor(Math.random() * room.players.length);

      room.players.forEach((player, index) => {
        player.role = index === impostorIndex ? "impostor" : "innocent";
        player.word = index === impostorIndex ? impostorWord : mainWord;
        player.isAlive = true;
      });

      room.status = "playing";
      room.players.forEach((player) => {
        io.to(player.id).emit("game_started", {
          role: player.role,
          word: player.word,
          category: room.category,
        });
      });
    } catch (error) {
      console.error("Error al obtener palabras:", error);
    }
  });

  socket.on("restart_game", (roomCode) => {
    const room = rooms[roomCode];
    if (room && room.host === socket.id) {
      // Resetear el estado de la sala
      room.status = "waiting";
      room.votes = {};
      room.votedPlayers = new Set();

      // Limpiar datos de juego de los jugadores
      room.players.forEach((p) => {
        p.role = null;
        p.word = null;
        p.isAlive = true;
      });

      // Avisar a todos que vuelvan al lobby
      io.to(roomCode).emit("game_restarted", {
        players: room.players,
        category: room.category,
      });
    }
  });

  // --- LOGICA DE DESCONEXIÓN (Siguiente paso importante) ---
  socket.on("disconnect", () => {
    // Buscar en qué sala estaba el jugador que se fue
    for (const roomCode in rooms) {
      const room = rooms[roomCode];
      const playerIndex = room.players.findIndex((p) => p.id === socket.id);

      if (playerIndex !== -1) {
        const disconnectedPlayer = room.players[playerIndex];

        // 1. Si el juego aún no empezaba, simplemente lo sacamos
        if (room.status === "waiting") {
          room.players.splice(playerIndex, 1);
          io.to(roomCode).emit("room_update", {
            players: room.players,
            hostId: room.host,
          });
        }
        // 2. Si el juego estaba en curso
        else if (room.status === "playing" || room.status === "voting") {
          // REGLA A: Si el IMPOSTOR se desconecta, fin del juego automático
          if (disconnectedPlayer.role === "impostor") {
            io.to(roomCode).emit("voting_result", {
              type: "victory_innocents",
              eliminated: `${disconnectedPlayer.name} (se desconectó)`,
            });
            room.status = "finished";
          }
          // REGLA B: Si un INOCENTE se desconecta
          else {
            disconnectedPlayer.isAlive = false;
            // Comprobar si ahora hay empate técnico (Inocentes vivos <= Impostores vivos)
            const aliveInnocents = room.players.filter(
              (p) => p.role === "innocent" && p.isAlive
            );
            if (aliveInnocents.length <= 1) {
              io.to(roomCode).emit("voting_result", {
                type: "victory_impostor",
                eliminated: `${disconnectedPlayer.name} (se desconectó)`,
              });
              room.status = "finished";
            } else {
              // El juego sigue, avisamos a los demás
              io.to(roomCode).emit("room_update", {
                players: room.players,
                hostId: room.host,
              });
            }
          }
        }
        break;
      }
    }
  });
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => console.log(`Servidor corriendo en puerto ${PORT}`));