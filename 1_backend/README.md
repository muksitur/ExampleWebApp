# 1_backend

## Project setup
```
npm install
```

### Start the backend server
```
npm run start
```

The backend reads `DB_PASSWORD` from the environment. For local development,
set it in an ignored `1_backend/.env` file before starting the server.

Todo, Story, and Task service handlers log successful CRUD responses with
`console.log` and failed responses with `console.error`. The React frontend
logs each API response or error in the browser developer console.

### Run unit tests: start the backend server before running unit tests
```
npm run test-only
```

### Run isolated unit tests
```
npm run test:unit
```

### Read swagger documentation: start the backend server before visiting the swagger documentation in
```
http://localhost:4800/example/v1/swagger/
```