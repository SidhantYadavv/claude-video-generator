import pkg from 'pg';
const { Client } = pkg;
const client = new Client({
  connectionString: 'postgresql://veo-user:CIHLr0Z5wJp4O9qdTaDuVA%3D%3D@127.0.0.1:5432/veo'
});

async function run() {
  await client.connect();
  // We'll update the table based on what the schema structure is. 
  // Normally the field is "generations_left" or "credits" in the users table.
  const tables = await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public'");
  console.log("Tables:", tables.rows.map(r => r.table_name));
  
  if (tables.rows.some(r => r.table_name === 'users')) {
      const res = await client.query("UPDATE users SET video_generations_limit = 10000, generation_seconds_limit = 10000");
      console.log("Updated rows:", res.rowCount);
  }
  await client.end();
}
run();
