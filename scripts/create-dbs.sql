-- Run once by the Postgres container on first boot (docker-entrypoint-initdb.d).
-- One database per service: services never share tables.
CREATE DATABASE auth_db;
CREATE DATABASE orders_db;
CREATE DATABASE inventory_db;
CREATE DATABASE shipments_db;
CREATE DATABASE notifications_db;
