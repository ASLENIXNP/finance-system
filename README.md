# ASLENIX Finance — local PostgreSQL

The app now uses a local PostgreSQL database through the included Node API. It no longer contains a hosted database client, hosted credentials, or hosted migration files.

## First-time setup

1. Install PostgreSQL locally and create the database:

   ```powershell
   createdb -U postgres aslenix_finance
   ```

2. Create the schema and initial local administrator:

   ```powershell
   psql -U postgres -d aslenix_finance -f database_setup.sql
   ```

3. Set `DATABASE_URL` in `.env` if your PostgreSQL username, password, host, port, or database name differs from the supplied local default.

4. Start both the API and frontend:

   ```powershell
   npm run dev
   ```

Open the Vite address displayed in the terminal (normally `http://localhost:5173`). The local API runs on port `3001`.

The seeded local administrator is `aslenixtech@gmail.com` with password `aslenix@3212`. Change that password and the `JWT_SECRET` before using the app beyond local development.
