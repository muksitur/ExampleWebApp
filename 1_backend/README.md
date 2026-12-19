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