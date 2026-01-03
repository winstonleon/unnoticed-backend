const mongoose = require("mongoose");
const WordPair = require("./models/WordPair");
const wordsData = require("./data/words.json");

// CONÉCTATE CON TU URI REAL
mongoose
  .connect(
    "mongodb+srv://myAtlasDBUser:MiPassword123@myatlasclusteredu.culjcvs.mongodb.net/?appName=myAtlasClusterEDU"
  )
  .then(async () => {
    console.log("Conectado para sembrar datos...");

    // Limpiar base de datos actual para no duplicar
    await WordPair.deleteMany({});

    const bulkData = [];

    // Transformar el JSON al formato de la DB
    for (const category in wordsData) {
      wordsData[category].forEach((pair) => {
        bulkData.push({
          category: category,
          p1: pair.p1,
          p2: pair.p2,
        });
      });
    }

    await WordPair.insertMany(bulkData);
    console.log("¡Palabras subidas con éxito!");
    process.exit();
  })
  .catch((err) => console.error(err));
