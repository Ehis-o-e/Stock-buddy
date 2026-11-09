import app from './app';
import dotenv from 'dotenv';
import prisma from './config/database';
import type { Server } from 'node:http';

dotenv.config();

const PORT = Number(process.env.PORT || 5050);

let server: Server | undefined;
let isShuttingDown = false;

// Initialize database connection
async function startServer() {
    try {
        // Test database connection
        await prisma.$connect();
        console.log('✅ Database connected successfully');

        // Start server
        server =app.listen(PORT, '0.0.0.0', () => {
            console.log(` Server running on port ${PORT}`);
            console.log(` Environment: ${process.env.NODE_ENV || 'development'}`);
            console.log(` URL: http://localhost:${PORT}`);
        });
    } catch (error) {
        console.error(' Failed to connect to database:', error);
        process.exit(1);
    }
}

// Graceful shutdown

async function shutdown(signal: string) {
     if (isShuttingDown) return;

    isShuttingDown = true;

    console.log(`${signal} received. Starting graceful shutdown...`);

    // Prevent indefinite shutdown
    const timeout = setTimeout(() => {
        console.error('Shutdown timeout exceeded');
        process.exit(1);
    }, 15000);

     try {
        // Stop accepting new connections and wait
        // for active HTTP requests to finish
        const httpServer = server;

        if (httpServer) {
            await new Promise<void>((resolve, reject) => {
                httpServer.close((error) => {
                    if (error) {
                        reject(error);
                        return;
                    }

                    resolve();
                });
            });
        }

        // Disconnect after requests finish
        await prisma.$disconnect();

        clearTimeout(timeout);

        console.log('Graceful shutdown complete');
        process.exit(0);
    } catch (error) {
        console.error('Shutdown failed:', error);
        process.exit(1);
    }
}

process.on('SIGINT', () => {
    void shutdown('SIGINT');
})

process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
});

void startServer();