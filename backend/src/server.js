import app from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/prisma.js';
import { assertUatIdentity, uatIdentitySql } from './config/local-uat.js';

if (process.env.BOOKING_PHASE12_UAT === '1') {
  try {
    const [identity] = await prisma.$queryRawUnsafe(uatIdentitySql);
    assertUatIdentity(identity, process.env.PHASE12_DATA_DIRECTORY);
  } catch {
    await prisma.$disconnect();
    throw new Error('PHASE12_STARTUP_IDENTITY_BLOCKED');
  }
}

app.listen(env.port, env.host, () => {
  console.log(`API listening on http://${env.host || 'localhost'}:${env.port} (${env.nodeEnv})`);
});
