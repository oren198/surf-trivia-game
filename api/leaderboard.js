'use strict';
// Public leaderboard API for the surf game.
//   GET  /api/leaderboard            -> { entries: [{name, score} x top 20] }
//   POST /api/leaderboard {name, score} -> saves (best score per name kept)
// Storage: one private JSON file in a Vercel Blob store (BLOB_READ_WRITE_TOKEN is injected by Vercel).

const { put, get, BlobPreconditionFailedError, BlobError } = require('@vercel/blob');
const { createHandler, emptyBoard } = require('./_core');

const PATHNAME = 'leaderboard/board.json';

const blobStore = {
  async read() {
    const result = await get(PATHNAME, { access: 'private', useCache: false });
    if (!result || result.statusCode !== 200) return { board: emptyBoard(), etag: null };
    const text = await new Response(result.stream).text();
    let board;
    try { board = JSON.parse(text); } catch (_) { board = emptyBoard(); }
    if (!board || !Array.isArray(board.entries)) board = emptyBoard();
    return { board, etag: result.blob.etag };
  },
  // Optimistic concurrency: returns false when someone else wrote first (caller retries).
  async write(board, etag) {
    try {
      await put(PATHNAME, JSON.stringify(board), {
        access: 'private',
        contentType: 'application/json',
        allowOverwrite: etag !== null,
        ...(etag ? { ifMatch: etag } : {}),
        addRandomSuffix: false,
      });
      return true;
    } catch (err) {
      if (err instanceof BlobPreconditionFailedError) return false;
      if (etag === null && err instanceof BlobError && /already exists/i.test(err.message || '')) return false;
      throw err;
    }
  },
};

module.exports = createHandler(blobStore);
