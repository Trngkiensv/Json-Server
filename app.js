'use strict';

// Vercel detects this Express entry point. Local npm start still uses src/server.js.
const express = require('express');
const { createApp } = require('./src/server');
const { getConfig } = require('./src/config');

const app = express();
app.disable('x-powered-by');

try {
  app.use(createApp(getConfig()));
} catch {
  // Do not fall back to an ephemeral JSON file or expose environment secrets.
  app.use((_req, res) => res.status(503).json({
    error: 'API configuration is unavailable. Check server environment variables, including DATABASE_URL.'
  }));
}

module.exports = app;
