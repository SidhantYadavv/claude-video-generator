import pkg from 'pg';
const { Client } = pkg;
const client = new Client({
    connectionString: 'postgresql://veo-user:CIHLr0Z5wJp4O9qdTaDuVA%3D%3D@127.0.0.1:5432/veo'
});

async function run() {
    await client.connect();
    const tables = await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public'");
    console.log("Tables in DB:", tables.rows.map(r => r.table_name));

    if (tables.rows.some(r => r.table_name === 'users')) {
        const usersInfo = await client.query("SELECT column_name FROM information_schema.columns WHERE table_name='users'");
        console.log("Columns in users table:", usersInfo.rows.map(r => r.column_name));

        // Attempt to update common credit columns
        try {
            const res = await client.query("UPDATE users SET video_generations_limit = 10000, generation_seconds_limit = 100000");
            console.log("Updated rows via video_generations_limit:", res.rowCount);
        } catch (e) {
            console.log("did not find video_generations_limit columns", e.message);
        }
        try {
            const res = await client.query("UPDATE users SET subscription_tier = 'PRO', trial_eligible = true");
            console.log("Updated rows via subscription_tier PRO:", res.rowCount);
        } catch (e) {
            console.log("could not set PRO:", e.message);
        }
    }
    await client.end();
}
run();
