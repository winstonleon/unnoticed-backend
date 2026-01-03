const mongoose = require("mongoose");

const wordPairSchema = new mongoose.Schema({
  category: String,
  p1: String,
  p2: String,
});

module.exports = mongoose.model("WordPair", wordPairSchema);
