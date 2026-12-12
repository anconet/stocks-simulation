import "dotenv/config";
import { app } from "./app.ts";

const portValue = process.env.PORT ?? "3000";
if (!/^\d+$/.test(portValue)) {
  throw new Error("PORT must be an integer between 1 and 65535");
}

const port = Number(portValue);
if (port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535");
}

app.listen(port, "0.0.0.0", () => {
  console.log(`Server listening on port ${port}`);
});
