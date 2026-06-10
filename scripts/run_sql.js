const fs = require('fs')
const path = require('path')
const dotenv = require('dotenv')
const { Client } = require('pg')

dotenv.config()

const sqlFile = process.argv[2]

if (!sqlFile) {
  console.error('Usage: node scripts/run_sql.js <sql-file-path>')
  process.exit(1)
}

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set. Update .env and try again.')
  process.exit(1)
}

const filePath = path.resolve(sqlFile)

if (!fs.existsSync(filePath)) {
  console.error(`SQL file not found: ${filePath}`)
  process.exit(1)
}

const sql = fs.readFileSync(filePath, 'utf8')

const client = new Client({
  connectionString: process.env.DATABASE_URL,
})

const run = async () => {
  try {
    await client.connect()
    await client.query(sql)
    console.log(`Executed SQL file: ${sqlFile}`)
  } catch (err) {
    console.error(`Failed to execute SQL file: ${sqlFile}`)
    console.error(err.message || err)
    if (err.stack) {
      console.error(err.stack)
    }
    process.exitCode = 1
  } finally {
    await client.end()
  }
}

run()
