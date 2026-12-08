const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const pinoHttp = require('pino-http');
const healthRouter = require('./routes/health');
const configRouter = require('./routes/config');
const authRouter = require('./routes/auth');
const usersRouter = require('./routes/users');
const stationsRouter = require('./routes/stations');
const portsRouter = require('./routes/ports');
const bookingsRouter = require('./routes/bookings');
const reportsRouter = require('./routes/reports');
const sessionsRouter = require('./routes/sessions');
const paymentsRouter = require('./routes/payments');
const incidentsRouter = require('./routes/incidents');
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');
const { logger } = require('./logger');

const app = express();

const frontendUrl = process.env.FRONTEND_URL ?? 'http://localhost:5173';

app.use(helmet());
app.use(cors({ origin: frontendUrl }));
app.use(express.json());
app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/health' } }));

app.use(healthRouter);
app.use(configRouter);
app.use(authRouter);
app.use(usersRouter);
app.use(stationsRouter);
app.use(portsRouter);
app.use(bookingsRouter);
app.use(reportsRouter);
app.use(sessionsRouter);
app.use(paymentsRouter);
app.use(incidentsRouter);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
