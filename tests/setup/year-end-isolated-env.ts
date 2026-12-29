const ISOLATED_URL = 'postgres://postgres:postgres@127.0.0.1:55441/year_end_lifecycle_test';

process.env.DATABASE_URL = ISOLATED_URL;
process.env.DIRECT_DATABASE_URL = ISOLATED_URL;
