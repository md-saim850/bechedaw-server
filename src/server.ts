import { connectDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import app from "./app.js";

await connectDatabase();

app.listen(env.PORT, () =>
  console.log(`Bechedaw API listening on ${env.PORT}`),
);
