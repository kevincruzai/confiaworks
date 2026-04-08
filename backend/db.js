import sqlite3 from 'sqlite3';
import { fileURLToPath } from 'url';
import path from 'path';
import bcrypt from 'bcryptjs';

sqlite3.verbose();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const db = new sqlite3.Database(path.join(__dirname, 'database', 'confiaworks.db'));

export function all(sql, params = []) {
  return new Promise((res, rej) => db.all(sql, params, (e, rows) => e ? rej(e) : res(rows)));
}
export function get(sql, params = []) {
  return new Promise((res, rej) => db.get(sql, params, (e, row) => e ? rej(e) : res(row)));
}
export function run(sql, params = []) {
  return new Promise((res, rej) => db.run(sql, params, function (e) { e ? rej(e) : res(this); }));
}

export function initDb() {
  db.serialize(() => {
    // ── users ──────────────────────────────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS users (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      email       TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role        TEXT DEFAULT 'client',
      status      TEXT DEFAULT 'active',
      phone       TEXT,
      whatsapp    TEXT,
      firebase_uid TEXT,
      created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at  DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    // Add firebase_uid column if upgrading from older schema
    db.run(`ALTER TABLE users ADD COLUMN firebase_uid TEXT`, () => {});
    db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_firebase_uid ON users(firebase_uid) WHERE firebase_uid IS NOT NULL`, () => {});

    // ── client_profiles ────────────────────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS client_profiles (
      id                   INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id              INTEGER UNIQUE NOT NULL REFERENCES users(id),
      full_name            TEXT,
      address              TEXT,
      city                 TEXT,
      department           TEXT,
      latitude             REAL,
      longitude            REAL,
      profile_image_url    TEXT,
      membership_type      TEXT DEFAULT 'gratuita',
      membership_started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      membership_expires_at DATETIME,
      orders_this_month    INTEGER DEFAULT 0,
      average_rating       REAL DEFAULT 0,
      rating_count         INTEGER DEFAULT 0,
      created_at           DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at           DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ── technician_profiles ────────────────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS technician_profiles (
      id                   INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id              INTEGER UNIQUE NOT NULL REFERENCES users(id),
      full_name            TEXT,
      dui                  TEXT,
      bio                  TEXT,
      profile_image_url    TEXT,
      kyc_status           TEXT DEFAULT 'pending',
      kyc_rejection_reason TEXT,
      membership_type      TEXT DEFAULT 'gratuita',
      membership_level     TEXT DEFAULT 'bronce',
      membership_expires_at DATETIME,
      trust_level          TEXT DEFAULT 'madera',
      average_rating       REAL DEFAULT 0,
      rating_count         INTEGER DEFAULT 0,
      completed_orders     INTEGER DEFAULT 0,
      specialties          TEXT DEFAULT '[]',
      city                 TEXT,
      department           TEXT,
      latitude             REAL,
      longitude            REAL,
      availability_status  TEXT DEFAULT 'disponible',
      dui_number           TEXT,
      dui_name_extracted   TEXT,
      dui_dob              TEXT,
      dui_expiry           TEXT,
      dui_ai_verified      INTEGER DEFAULT 0,
      dui_ai_verified_at   DATETIME,
      created_at           DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at           DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    // Migration: add columns to existing installs (safe to run multiple times)
    db.run(`ALTER TABLE technician_profiles ADD COLUMN availability_status TEXT DEFAULT 'disponible'`, () => {});
    db.run(`ALTER TABLE technician_profiles ADD COLUMN dui_number TEXT`, () => {});
    db.run(`ALTER TABLE technician_profiles ADD COLUMN dui_name_extracted TEXT`, () => {});
    db.run(`ALTER TABLE technician_profiles ADD COLUMN dui_dob TEXT`, () => {});
    db.run(`ALTER TABLE technician_profiles ADD COLUMN dui_expiry TEXT`, () => {});
    db.run(`ALTER TABLE technician_profiles ADD COLUMN dui_ai_verified INTEGER DEFAULT 0`, () => {});
    db.run(`ALTER TABLE technician_profiles ADD COLUMN dui_ai_verified_at DATETIME`, () => {});

    // ── service_categories ─────────────────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS service_categories (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      name        TEXT NOT NULL,
      description TEXT,
      icon        TEXT DEFAULT 'home_repair_service',
      color       TEXT DEFAULT '#1a56db',
      is_active   INTEGER DEFAULT 1,
      created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ── services ───────────────────────────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS services (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER REFERENCES service_categories(id),
      name        TEXT NOT NULL,
      description TEXT,
      base_price  REAL DEFAULT 0,
      unit        TEXT DEFAULT 'servicio',
      is_active   INTEGER DEFAULT 1,
      created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ── technician_services ────────────────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS technician_services (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      technician_id  INTEGER REFERENCES technician_profiles(id),
      service_id     INTEGER REFERENCES services(id),
      custom_price   REAL,
      UNIQUE(technician_id, service_id)
    )`);

    // ── orders ─────────────────────────────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS orders (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number    TEXT NOT NULL UNIQUE,
      client_id       INTEGER REFERENCES client_profiles(id),
      technician_id   INTEGER REFERENCES technician_profiles(id),
      service_id      INTEGER REFERENCES services(id),
      category_id     INTEGER REFERENCES service_categories(id),
      status          TEXT DEFAULT 'open',
      title           TEXT,
      description     TEXT,
      address         TEXT NOT NULL,
      city            TEXT,
      department      TEXT,
      latitude        REAL,
      longitude       REAL,
      scheduled_date  DATETIME,
      completed_date  DATETIME,
      estimated_price REAL,
      final_price     REAL,
      payment_status  TEXT DEFAULT 'pending',
      created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ── order_proposals ────────────────────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS order_proposals (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id           INTEGER NOT NULL REFERENCES orders(id),
      technician_id      INTEGER NOT NULL REFERENCES technician_profiles(id),
      proposed_price     REAL NOT NULL,
      comment            TEXT,
      estimated_duration TEXT,
      status             TEXT DEFAULT 'pending',
      created_at         DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at         DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ── order_ratings ──────────────────────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS order_ratings (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id       INTEGER UNIQUE NOT NULL REFERENCES orders(id),
      client_id      INTEGER REFERENCES client_profiles(id),
      technician_id  INTEGER REFERENCES technician_profiles(id),
      rating         INTEGER NOT NULL,
      comment        TEXT,
      created_at     DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ── client_addresses ───────────────────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS client_addresses (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id  INTEGER REFERENCES client_profiles(id),
      alias      TEXT NOT NULL,
      address    TEXT NOT NULL,
      city       TEXT,
      department TEXT,
      latitude   REAL,
      longitude  REAL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ── notifications ──────────────────────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS notifications (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER REFERENCES users(id),
      type       TEXT DEFAULT 'info',
      title      TEXT NOT NULL,
      message    TEXT DEFAULT '',
      is_read    INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ── kyc_documents ──────────────────────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS kyc_documents (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      technician_id    INTEGER NOT NULL REFERENCES technician_profiles(id),
      document_type    TEXT NOT NULL,
      file_name        TEXT,
      file_path        TEXT,
      status           TEXT DEFAULT 'pending',
      rejection_reason TEXT,
      ai_extraction    TEXT,
      ai_confidence    REAL,
      created_at       DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at       DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    db.run(`ALTER TABLE kyc_documents ADD COLUMN ai_extraction TEXT`, () => {});
    db.run(`ALTER TABLE kyc_documents ADD COLUMN ai_confidence REAL`, () => {});

    // ── disputes ───────────────────────────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS disputes (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id    INTEGER REFERENCES orders(id),
      reporter_id INTEGER REFERENCES users(id),
      reason      TEXT NOT NULL,
      description TEXT,
      status      TEXT DEFAULT 'open',
      resolution  TEXT,
      created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at  DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ── platform_payments ──────────────────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS platform_payments (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id        INTEGER REFERENCES users(id),
      transaction_id TEXT NOT NULL UNIQUE,
      amount         REAL NOT NULL,
      currency       TEXT DEFAULT 'USD',
      status         TEXT NOT NULL,
      payment_type   TEXT NOT NULL,
      reference      TEXT,
      created_at     DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ── technician_medals ──────────────────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS technician_medals (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      technician_id  INTEGER REFERENCES technician_profiles(id),
      medal_type     TEXT NOT NULL,
      progress       INTEGER DEFAULT 0,
      is_obtained    INTEGER DEFAULT 0,
      obtained_at    DATETIME,
      UNIQUE(technician_id, medal_type)
    )`);

    // ── client_subscriptions ──────────────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS client_subscriptions (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id       INTEGER NOT NULL REFERENCES client_profiles(id),
      plan            TEXT DEFAULT 'premium',
      amount          REAL DEFAULT 30.00,
      currency        TEXT DEFAULT 'USD',
      status          TEXT DEFAULT 'active',
      card_last4      TEXT,
      card_brand      TEXT,
      transaction_ref TEXT UNIQUE,
      starts_at       DATETIME DEFAULT CURRENT_TIMESTAMP,
      expires_at      DATETIME,
      created_at      DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ── settings ───────────────────────────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT
    )`);

    // ── chat_messages ──────────────────────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS chat_messages (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_id       INTEGER NOT NULL REFERENCES users(id),
      receiver_id     INTEGER NOT NULL REFERENCES users(id),
      message         TEXT NOT NULL,
      is_read         INTEGER DEFAULT 0,
      created_at      DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);
    db.run(`CREATE INDEX IF NOT EXISTS idx_chat_pair ON chat_messages(sender_id, receiver_id)`);

    // ── missed_searches ────────────────────────────────────────────────────
    db.run(`CREATE TABLE IF NOT EXISTS missed_searches (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      query      TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // ── orders.views_count (add if missing) ───────────────────────────────
    db.run(`ALTER TABLE orders ADD COLUMN views_count INTEGER DEFAULT 0`, () => {});
  });
}

// ── Seed data ──────────────────────────────────────────────────────────────
export async function seedData() {
  // Admin user
  const adminEx = await get('SELECT id FROM users WHERE email=?', ['admin@confiaworks.com']);
  if (!adminEx) {
    const hash = await bcrypt.hash('Admin2026!', 10);
    const r = await run('INSERT INTO users(email,password_hash,role,status) VALUES(?,?,?,?)',
      ['admin@confiaworks.com', hash, 'admin', 'active']);
    await run('INSERT INTO client_profiles(user_id,full_name) VALUES(?,?)', [r.lastID, 'Admin ConfiaWork']);
  }

  // Service categories
  const catEx = await get('SELECT id FROM service_categories LIMIT 1');
  if (!catEx) {
    const categories = [
      ['Plomería',        'Reparación de tuberías, llaves, drenajes y más',            'plumbing',          '#2563eb'],
      ['Electricidad',    'Instalaciones eléctricas, breakers, tomacorrientes',         'bolt',              '#d97706'],
      ['HVAC / Clima',    'Aire acondicionado, calefacción, ventilación',               'ac_unit',           '#0891b2'],
      ['Carpintería',     'Muebles, puertas, ventanas y reparaciones en madera',        'carpenter',         '#92400e'],
      ['Pintura',         'Pintura interior y exterior, texturas, acabados',            'format_paint',      '#7c3aed'],
      ['Limpieza',        'Limpieza del hogar, oficinas y espacios comerciales',        'cleaning_services', '#059669'],
      ['Jardinería',      'Poda, mantenimiento de jardines y áreas verdes',             'yard',              '#16a34a'],
      ['Cerrajería',      'Apertura de puertas, cambio de cerraduras, llaves',          'lock',              '#dc2626'],
      ['Mudanzas',        'Servicios de mudanza y transporte de muebles',               'local_shipping',    '#7c3aed'],
      ['Reparaciones',    'Reparaciones generales del hogar',                           'build',             '#64748b'],
      ['Salud y Cuidados','Enfermería domiciliar, cuidado de adultos mayores y niños',  'medical_services',  '#ef4444'],
      ['Mecánica',        'Reparación de electrodomésticos y equipos del hogar',        'construction',      '#6366f1'],
    ];
    for (const [name, description, icon, color] of categories) {
      await run('INSERT INTO service_categories(name,description,icon,color) VALUES(?,?,?,?)',
        [name, description, icon, color]);
    }

    // Services per category
    const services = [
      [1,  'Destape de tuberías',            'Destape de lavamanos, inodoros y desagues',           35,  'servicio'],
      [1,  'Instalación de llave',           'Instalación o cambio de llaves de agua',              25,  'unidad'],
      [1,  'Reparación de fuga',             'Reparación de fugas en tuberías visibles',            40,  'servicio'],
      [2,  'Instalación de tomacorriente',   'Cambio o instalación de tomacorrientes',              20,  'unidad'],
      [2,  'Revisión eléctrica',             'Diagnóstico de tablero eléctrico',                    45,  'servicio'],
      [2,  'Cambio de breaker',              'Reemplazo de interruptor de circuito',                30,  'unidad'],
      [3,  'Mantenimiento de A/C',           'Limpieza y revisión de unidad de aire',               50,  'unidad'],
      [3,  'Instalación de A/C',             'Instalación de unidad split residencial',             120, 'unidad'],
      [3,  'Carga de gas refrigerante',      'Recarga de refrigerante R-410A o R-22',               65,  'servicio'],
      [4,  'Reparación de mueble',           'Reparación de bisagras, cajones, puertas',            30,  'hora'],
      [4,  'Instalación de puerta',          'Instalación de puerta interior o exterior',           80,  'unidad'],
      [4,  'Fabricación a medida',           'Fabricación de muebles de madera a medida',           150, 'proyecto'],
      [5,  'Pintura de habitación',          'Pintura interior con 2 manos de color',               60,  'habitación'],
      [5,  'Pintura exterior',               'Pintura de fachada con anticorrosivo',                5,   'm²'],
      [6,  'Limpieza profunda hogar',        'Limpieza completa del hogar',                         45,  'servicio'],
      [6,  'Limpieza de oficina',            'Limpieza mensual de espacio de trabajo',              35,  'sesión'],
      [7,  'Poda de jardín',                 'Corte y mantenimiento de plantas y grama',            30,  'sesión'],
      [7,  'Diseño de jardín',               'Diseño y siembra de plantas ornamentales',            80,  'proyecto'],
      [8,  'Apertura de puerta',             'Apertura de puerta sin llave sin daños',              40,  'servicio'],
      [8,  'Cambio de cerradura',            'Instalación de cerradura de alta seguridad',          55,  'unidad'],
      [9,  'Mudanza local',                  'Transporte de muebles dentro de la ciudad',           80,  'servicio'],
      [10, 'Reparación general',             'Reparaciones menores en el hogar',                    25,  'hora'],
      [11, 'Enfermería domiciliar',          'Aplicación de medicación, curaciones y monitoreo',    35,  'visita'],
      [11, 'Cuidado de adulto mayor',        'Cuidado y acompañamiento de personas mayores',        50,  'día'],
      [11, 'Cuidado de niños',               'Cuidado y supervisión de menores en el hogar',        40,  'día'],
      [12, 'Reparación de electrodoméstico', 'Diagnóstico y reparación de lavadoras, refrigeradoras',55, 'servicio'],
      [12, 'Instalación de electrodoméstico','Instalación de cocina, lavadora, secadora',           45,  'unidad'],
    ];
    for (const [cat, name, desc, price, unit] of services) {
      await run('INSERT INTO services(category_id,name,description,base_price,unit) VALUES(?,?,?,?,?)',
        [cat, name, desc, price, unit]);
    }
  } else {
    // Ensure new categories exist even on existing DBs
    for (const [name, desc, icon, color] of [
      ['Salud y Cuidados', 'Enfermería domiciliar, cuidado de adultos mayores y niños', 'medical_services', '#ef4444'],
      ['Mecánica',         'Reparación de electrodomésticos y equipos del hogar',       'construction',     '#6366f1'],
    ]) {
      const ex = await get('SELECT id FROM service_categories WHERE name=?', [name]);
      if (!ex) await run('INSERT INTO service_categories(name,description,icon,color) VALUES(?,?,?,?)', [name, desc, icon, color]);
    }
  }

  // ── Technician seed data with El Salvador coordinates ──────────────────
  const techEx = await get('SELECT id FROM technician_profiles LIMIT 1');
  if (!techEx) {
    const techs = [
      // name, email, phone, dui, bio, city, dept, lat, lng, specialties, rating, ratingCnt, completed, memType, memLevel, trust, kyc, avail
      ['Carlos Martínez González',   'carlos.martinez@cw.sv',   '7711-2233', '01234567-8', 'Plomero certificado con 10 años de experiencia en instalaciones residenciales y comerciales en San Salvador.',                       'San Salvador',     'San Salvador',  13.6929, -89.2182, '["Plomería","Instalaciones"]',     4.8, 42, 67, 'premium', 'oro',   'diamante', 'approved', 'disponible'],
      ['Roberto García López',       'roberto.garcia@cw.sv',    '7722-3344', '02345678-9', 'Electricista graduado del ITCA. Especialista en instalaciones industriales y residenciales en Santa Ana.',                          'Santa Ana',        'Santa Ana',     13.9944, -89.5594, '["Electricidad","Tableros"]',      4.7, 38, 55, 'premium', 'oro',   'platino',  'approved', 'disponible'],
      ['Miguel Ángel Hernández',     'miguel.hernandez@cw.sv',  '7733-4455', '03456789-0', 'Técnico certificado en HVAC con 8 años de experiencia. Atiendo toda la zona oriental de El Salvador.',                             'San Miguel',       'San Miguel',    13.4833, -88.1833, '["HVAC / Clima","Refrigeración"]', 4.6, 29, 44, 'premium', 'plata', 'oro',      'approved', 'ocupado'],
      ['Jorge Alberto López',        'jorge.lopez@cw.sv',       '7744-5566', '04567890-1', 'Carpintero con taller propio en Soyapango. Fabricamos muebles a medida y hacemos reparaciones de todo tipo.',                       'Soyapango',        'San Salvador',  13.7167, -89.1500, '["Carpintería","Muebles"]',        4.9, 51, 82, 'premium', 'oro',   'diamante', 'approved', 'disponible'],
      ['Ana Beatriz Flores',         'ana.flores@cw.sv',        '7755-6677', '05678901-2', 'Especialista en limpieza profunda, desinfección y organización del hogar. Trabajo con productos eco-amigables.',                   'San Salvador',     'San Salvador',  13.7050, -89.2100, '["Limpieza","Organización"]',      4.7, 35, 58, 'premium', 'plata', 'oro',      'approved', 'disponible'],
      ['María del Carmen García',    'maria.garcia@cw.sv',      '7766-7788', '06789012-3', 'Servicio de limpieza residencial y comercial. Más de 5 años sirviendo en Santa Tecla y sus alrededores.',                         'Santa Tecla',      'La Libertad',   13.6719, -89.2806, '["Limpieza","Limpieza de oficina"]',4.5, 22, 36, 'gratuita','bronce','madera',   'approved', 'disponible'],
      ['Pedro Antonio Romero',       'pedro.romero@cw.sv',      '7777-8899', '07890123-4', 'Pintor profesional con 12 años de experiencia en pintura decorativa, texturas y acabados especiales.',                             'Mejicanos',        'San Salvador',  13.7333, -89.2167, '["Pintura","Decoración"]',         4.8, 44, 71, 'premium', 'oro',   'platino',  'approved', 'disponible'],
      ['Luis Ernesto Flores',        'luis.flores@cw.sv',       '7788-9900', '08901234-5', 'Jardinero en Antiguo Cuscatlán. Diseño y mantenimiento de jardines residenciales y corporativos.',                                  'Antiguo Cuscatlán','La Libertad',   13.6667, -89.2500, '["Jardinería","Paisajismo"]',      4.6, 28, 45, 'gratuita','bronce','madera',   'approved', 'disponible'],
      ['José Eduardo Torres',        'jose.torres@cw.sv',       '7799-0011', '09012345-6', 'Cerrajero con 7 años de experiencia. Apertura de vehículos, instalación de cajas fuertes y cerraduras inteligentes.',              'La Libertad',      'La Libertad',   13.4833, -89.3333, '["Cerrajería","Seguridad"]',       4.7, 33, 52, 'premium', 'plata', 'oro',      'approved', 'ocupado'],
      ['Mario Alejandro Gutiérrez',  'mario.gutierrez@cw.sv',   '7800-1122', '10123456-7', 'Empresa de mudanzas con 5 camionetas disponibles. Atendemos toda el área metropolitana de San Salvador.',                          'San Salvador',     'San Salvador',  13.7000, -89.2300, '["Mudanzas","Transporte"]',        4.5, 18, 30, 'premium', 'plata', 'oro',      'approved', 'disponible'],
      ['Carmen Alicia López',        'carmen.lopez@cw.sv',      '7811-2233', '11234567-8', 'Enfermera graduada con 8 años de experiencia. Servicio de enfermería domiciliar, aplicación de medicamentos y curaciones.',         'San Salvador',     'San Salvador',  13.6850, -89.2250, '["Salud y Cuidados","Enfermería"]',4.9, 56, 89, 'premium', 'oro',   'diamante', 'approved', 'disponible'],
      ['Rosa Elena Martínez',        'rosa.martinez@cw.sv',     '7822-3344', '12345678-9', 'Auxiliar de enfermería con especialización en cuidado de adultos mayores. Atiendo Santa Ana y Sonsonate.',                         'Santa Ana',        'Santa Ana',     13.9944, -89.5100, '["Salud y Cuidados","Adultos mayores"]',4.8,47,74,'premium','oro','platino','approved','disponible'],
      ['Elena Patricia Vásquez',     'elena.vasquez@cw.sv',     '7833-4455', '13456789-0', 'Cuidadora de niños y adultos mayores con más de 6 años de experiencia. Zona de Sonsonate.',                                        'Sonsonate',        'Sonsonate',     13.7167, -89.7167, '["Salud y Cuidados","Niños"]',     4.6, 30, 48, 'gratuita','bronce','madera',   'approved', 'disponible'],
      ['David Mauricio Morales',     'david.morales@cw.sv',     '7844-5566', '14567890-1', 'Electricista industrial y residencial. Certificado por el CSSP. Zona central de El Salvador.',                                     'San Salvador',     'San Salvador',  13.7100, -89.1800, '["Electricidad","Industrial"]',    4.7, 36, 57, 'premium', 'plata', 'oro',      'approved', 'no_disponible'],
      ['Fernando José Castro',       'fernando.castro@cw.sv',   '7855-6677', '15678901-2', 'Plomero especialista en instalaciones de sistemas de agua potable y aguas negras. Zona Paracentral.',                               'San Vicente',      'San Vicente',   13.6333, -88.7833, '["Plomería","Sistemas de agua"]',  4.5, 24, 39, 'gratuita','bronce','madera',   'approved', 'disponible'],
      ['Antonio Santiago Rivas',     'antonio.rivas@cw.sv',     '7866-7788', '16789012-3', 'Maestro carpintero con 15 años de experiencia. Especialista en madera de cedro y caoba. Zona norte del país.',                     'Chalatenango',     'Chalatenango',  14.0333, -88.9333, '["Carpintería","Restauración"]',   4.8, 40, 65, 'premium', 'plata', 'oro',      'approved', 'disponible'],
      ['Sofía Iveth Ramírez',        'sofia.ramirez@cw.sv',     '7877-8899', '17890123-4', 'Servicio de limpieza especializado con equipo profesional. Atiendo hogares, apartamentos y pequeñas empresas en San Salvador.',   'San Salvador',     'San Salvador',  13.6700, -89.2400, '["Limpieza","Fumigación"]',        4.6, 27, 43, 'gratuita','bronce','madera',   'approved', 'disponible'],
      ['Diego Enrique Aguilar',      'diego.aguilar@cw.sv',     '7888-9900', '18901234-5', 'Técnico HVAC especialista en mantenimiento preventivo y correctivo de sistemas de climatización. Zona Oriental.',                  'Usulután',         'Usulután',      13.3500, -88.4333, '["HVAC / Clima","Ventilación"]',   4.7, 32, 51, 'premium', 'plata', 'oro',      'approved', 'ocupado'],
      ['Raúl Edmundo Hernández',     'raul.hernandez@cw.sv',    '7899-0011', '19012345-6', 'Técnico en refrigeración y electrodomésticos. Reparo lavadoras, refrigeradoras, microondas y Aires acondicionados.',               'Cojutepeque',      'Cuscatlán',     13.7167, -88.9333, '["Mecánica","Refrigeración"]',     4.5, 20, 33, 'gratuita','bronce','madera',   'approved', 'disponible'],
      ['Isabel Lorena Molina',       'isabel.molina@cw.sv',     '7900-1122', '20123456-7', 'Enfermera profesional con especialidad en geriatría. Brindo cuidados integrales a adultos mayores en La Unión.',                   'La Unión',         'La Unión',      13.3333, -87.8500, '["Salud y Cuidados","Geriatría"]', 4.9, 53, 84, 'premium', 'oro',   'diamante', 'approved', 'disponible'],
      ['Alejandro Rafael Cruz',      'alejandro.cruz@cw.sv',    '7911-2233', '21234567-8', 'Pintor y decorador de interiores. Especialista en texturas decorativas, estuco veneciano y murales artísticos.',                   'San Salvador',     'San Salvador',  13.7300, -89.2000, '["Pintura","Decoración interior"]',4.8, 39, 63, 'premium', 'plata', 'oro',      'approved', 'disponible'],
      ['Gabriela Montes Peña',       'gabriela.montes@cw.sv',   '7922-3344', '22345678-9', 'Paisajista y jardinera con estudios en diseño de exteriores. Atiendo la zona de Zacatecoluca y sus alrededores.',                  'Zacatecoluca',     'La Paz',        13.5167, -88.8667, '["Jardinería","Diseño exterior"]', 4.6, 25, 40, 'gratuita','bronce','madera',   'approved', 'disponible'],
      ['Nelson Eduardo Campos',      'nelson.campos@cw.sv',     '7933-4455', '23456789-0', 'Cerrajero y técnico en seguridad electrónica. Instalación de cámaras, alarmas y sistemas de control de acceso.',                   'Ahuachapán',       'Ahuachapán',    13.9167, -89.8500, '["Cerrajería","Seguridad"]',       4.7, 31, 50, 'premium', 'plata', 'oro',      'approved', 'disponible'],
      ['Karina Beatriz Mendoza',     'karina.mendoza@cw.sv',    '7944-5566', '24567890-1', 'Servicio de limpieza profesional en el área de Ilopango y alrededores. Mesa de trabajo con equipo industrial.',                    'Ilopango',         'San Salvador',  13.7000, -89.1167, '["Limpieza","Industrial"]',        4.5, 19, 31, 'gratuita','bronce','madera',   'approved', 'disponible'],
      ['Oscar René Peña',            'oscar.pena@cw.sv',        '7955-6677', '25678901-2', 'Técnico en reparaciones generales del hogar. 10 años de experiencia resolviendo problemas de mantenimiento en Soyapango.',          'Soyapango',        'San Salvador',  13.7200, -89.1600, '["Reparaciones","Mantenimiento"]', 4.6, 26, 42, 'gratuita','bronce','madera',   'approved', 'disponible'],
      ['Héctor Mauricio Solís',      'hector.solis@cw.sv',      '7966-7788', '26789012-3', 'Técnico en electrodomésticos graduado del ITCA. Especialista en lavadoras LG, Samsung y Mabe. Zona de Apopa.',                    'Apopa',            'San Salvador',  13.8000, -89.1833, '["Mecánica","Electrodomésticos"]', 4.7, 34, 54, 'premium', 'plata', 'oro',      'approved', 'disponible'],
    ];

    for (const [name,email,phone,dui,bio,city,dept,lat,lng,specs,rating,ratingCnt,completed,memType,memLevel,trust,kyc,avail] of techs) {
      const hash = await bcrypt.hash('Tech2026!', 10);
      const u = await run(
        'INSERT INTO users(email,password_hash,role,status,phone) VALUES(?,?,?,?,?)',
        [email, hash, 'technician', 'active', phone]
      );
      await run(`INSERT INTO technician_profiles
        (user_id,full_name,dui,bio,kyc_status,membership_type,membership_level,trust_level,
         average_rating,rating_count,completed_orders,specialties,city,department,
         latitude,longitude,availability_status)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [u.lastID,name,dui,bio,kyc,'premium'===memType?'premium':'gratuita',
         memLevel,trust,rating,ratingCnt,completed,specs,city,dept,lat,lng,avail]
      );
    }

    // Sample client users
    const clients = [
      ['Juan Pablo Méndez',   'juan.mendez@example.sv',   '7600-1111', 'San Salvador', 'San Salvador', 13.6950, -89.2100],
      ['Lucía Esperanza Díaz','lucia.diaz@example.sv',    '7600-2222', 'Santa Tecla',  'La Libertad',  13.6800, -89.2700],
      ['Ricardo Alfaro',      'ricardo.alfaro@example.sv','7600-3333', 'Soyapango',    'San Salvador', 13.7100, -89.1400],
      ['Patricia Sorto',      'patricia.sorto@example.sv','7600-4444', 'San Miguel',   'San Miguel',   13.4900, -88.1800],
      ['Edwin Sandoval',      'edwin.sandoval@example.sv','7600-5555', 'Santa Ana',    'Santa Ana',    14.0000, -89.5500],
    ];
    for (const [name,email,phone,city,dept,lat,lng] of clients) {
      const hash = await bcrypt.hash('Client2026!', 10);
      const u = await run('INSERT INTO users(email,password_hash,role,status,phone) VALUES(?,?,?,?,?)',
        [email, hash, 'client', 'active', phone]);
      await run('INSERT INTO client_profiles(user_id,full_name,city,department,latitude,longitude) VALUES(?,?,?,?,?,?)',
        [u.lastID, name, city, dept, lat, lng]);
    }

    // Sample completed orders (spread over last 6 months for chart data)
    const catRows = await get('SELECT id FROM service_categories LIMIT 1');
    const firstCatId = catRows?.id || 1;
    const techRows = await all('SELECT id FROM technician_profiles LIMIT 10');
    const clientRows = await all('SELECT id FROM client_profiles WHERE user_id != 1 LIMIT 5');

    if (techRows.length && clientRows.length) {
      const now = Date.now();
      const sampleOrders = [
        // [clientIdx, techIdx, catOffset, daysAgo, status, price]
        [0, 0,  0, 175, 'completed', 40],  [1, 1,  1, 165, 'completed', 45],
        [2, 2,  2, 155, 'completed', 55],  [3, 3,  3, 148, 'completed', 80],
        [4, 4,  4, 140, 'completed', 60],  [0, 5,  5, 132, 'completed', 35],
        [1, 6,  0, 125, 'completed', 50],  [2, 7,  1, 118, 'completed', 45],
        [3, 8,  2, 110, 'completed', 65],  [4, 9,  3, 102, 'completed', 75],
        [0, 0,  4, 95,  'completed', 60],  [1, 1,  5, 88,  'completed', 40],
        [2, 2,  0, 80,  'completed', 55],  [3, 3,  1, 75,  'completed', 45],
        [4, 4,  2, 68,  'completed', 80],  [0, 5,  3, 60,  'completed', 35],
        [1, 6,  0, 55,  'completed', 50],  [2, 7,  1, 48,  'completed', 65],
        [3, 8,  2, 40,  'completed', 45],  [4, 9,  3, 35,  'completed', 75],
        [0, 0,  4, 28,  'completed', 60],  [1, 1,  0, 22,  'completed', 40],
        [2, 2,  1, 18,  'completed', 55],  [3, 3,  2, 14,  'completed', 80],
        [4, 4,  3, 10,  'completed', 50],  [0, 5,  4, 7,   'completed', 35],
        [1, 6,  0, 5,   'in_progress', 65],[2, 7,  1, 4,   'assigned',  45],
        [3, 8,  2, 3,   'open',       0],  [4, 9,  3, 2,   'open',      0],
        [0, 0,  0, 1,   'open',       0],
      ];
      for (const [ci, ti, catOff, daysAgo, status, price] of sampleOrders) {
        const client = clientRows[ci % clientRows.length];
        const tech   = techRows[ti  % techRows.length];
        const catId  = firstCatId + (catOff % 10);
        const createdAt = new Date(now - daysAgo * 86400000).toISOString();
        const num = 'CW-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2,5).toUpperCase();
        await run(`INSERT INTO orders(order_number,client_id,technician_id,category_id,status,title,address,city,department,final_price,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
          [num, client.id, status!=='open'?tech.id:null, catId, status,
           'Servicio de mantenimiento', 'Col. Escalón, San Salvador',
           'San Salvador', 'San Salvador', price||null, createdAt, createdAt]);
      }
    }
  }

  // Default settings
  const settingsData = [
    ['platform_name',        'ConfiaWork'],
    ['platform_url',         'https://confiaworksv.com'],
    ['contact_email',        'info@confiaworks.com'],
    ['contact_whatsapp',     '+50377393844'],
    ['primary_color',        '#1a56db'],
    ['accent_color',         '#f97316'],
    ['free_orders_per_month','3'],
    ['premium_price_client', '9.99'],
    ['premium_price_tech',   '19.99'],
  ];
  for (const [key, value] of settingsData) {
    await run('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)', [key, value]);
  }
}
