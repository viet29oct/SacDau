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
const walletRouter = require('./routes/wallet');
const paymentsRouter = require('./routes/payments');
const incidentsRouter = require('./routes/incidents');
const assistantRouter = require('./routes/assistant');
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');
const { logger } = require('./logger');
const { frontendOrigins } = require('./config/frontendOrigins');
const { trustProxySetting } = require('./config/trustProxy');
const { requireTrustedOrigin } = require('./middleware/originCheck');

const app = express();

// Chạy sau nginx/cloudflared: lấy IP thật từ X-Forwarded-For cho rate-limit và audit log.
// Chỉ bật khi có proxy (vd TRUST_PROXY=loopback); để trống thì client tự gửi header giả cũng không được tin.
const trustProxy = trustProxySetting();
if (trustProxy !== undefined) app.set('trust proxy', trustProxy);

app.use(helmet());
// credentials: trình duyệt chỉ gửi cookie đăng nhập sang api.* khi server cho phép
app.use(cors({ origin: frontendOrigins(), credentials: true }));
app.use(express.json());
app.use(requireTrustedOrigin);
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
app.use(walletRouter);
app.use(paymentsRouter);
app.use(incidentsRouter);
app.use(assistantRouter);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
