/**
 * Seed script: adds bios + technician_services to existing techs,
 * then inserts 25 new technicians with full profiles.
 * Run: node seed_technicians.js
 */
const sqlite3 = require('sqlite3').verbose();
const bcrypt  = require('bcryptjs');
const path    = require('path');

const DB = path.join(__dirname, 'database', 'confiaworks.db');
const db = new sqlite3.Database(DB);

const run  = (sql, p=[]) => new Promise((res,rej) => db.run(sql, p, function(e){ e ? rej(e) : res(this); }));
const get  = (sql, p=[]) => new Promise((res,rej) => db.get(sql, p, (e,r) => e ? rej(e) : res(r)));
const all  = (sql, p=[]) => new Promise((res,rej) => db.all(sql, p, (e,r) => e ? rej(e) : res(r)));

// ─── helpers ───────────────────────────────────────────────────────────────────
function rnd(min, max) { return Math.round(min + Math.random() * (max - min)); }
function rndFloat(min, max, dec=1) { return parseFloat((min + Math.random()*(max-min)).toFixed(dec)); }

// ─── SERVICES per category ─────────────────────────────────────────────────────
// cat 1=Plomería  2=Electricidad 3=HVAC 4=Carpintería 5=Pintura
// cat 6=Limpieza  7=Jardinería   8=Cerrajería 9=Mudanzas 10=Reparaciones
// cat 11=Salud    12=Mecánica

const CAT_SERVICES = {
  1:  [1, 2, 3],
  2:  [4, 5, 6],
  3:  [7, 8, 9],
  4:  [10, 11],
  5:  [12, 13],
  6:  [14, 15],
  7:  [16],
  8:  [17],
  9:  [18],
  10: [19],
  11: [],   // will use IDs added below
  12: [],   // will use IDs added below
};

// ─── BIOS for existing tech profile IDs (tp.id 1-26) ────────────────────────
const EXISTING_UPDATES = [
  { tpId:1,  catId:1,  bio:'Plomero profesional con 12 años de experiencia en reparaciones residenciales y comerciales. Especialista en destapes, reparación de fugas y instalación de tuberías. Trabajo garantizado.', rating:4.8, orders:67, avail:'disponible', trust:'plata', mem:'plata' },
  { tpId:2,  catId:2,  bio:'Electricista certificado con amplia experiencia en instalaciones residenciales, comerciales e industriales. Trabajo seguro y garantizado. Disponible para emergencias 24/7.', rating:4.7, orders:55, avail:'disponible', trust:'bronce', mem:'bronce' },
  { tpId:3,  catId:4,  bio:'Carpintero artesanal especializado en muebles a medida, reparación de puertas y ventanas. Trabajo con madera de alta calidad. Presupuesto sin compromiso.', rating:4.6, orders:44, avail:'disponible', trust:'bronce', mem:'bronce' },
  { tpId:4,  catId:5,  bio:'Pintor profesional con experiencia en interiores y exteriores. Manejo de pintura convencional, texturizados y estuco. Trabajo limpio y puntual.', rating:4.9, orders:82, avail:'disponible', trust:'oro', mem:'oro' },
  { tpId:5,  catId:6,  bio:'Servicios de limpieza domiciliar y empresarial. Limpieza profunda, mantenimiento periódico y desinfección. Equipo propio y productos incluidos.', rating:4.7, orders:58, avail:'disponible', trust:'plata', mem:'plata' },
  { tpId:6,  catId:3,  bio:'Técnico certificado en refrigeración y aire acondicionado. Instalación, mantenimiento y reparación de equipos Split, Mini-Split y sistemas centrales.', rating:4.5, orders:36, avail:'disponible', trust:'bronce', mem:'bronce' },
  { tpId:7,  catId:1,  bio:'Plomero con 8 años de experiencia. Destapes, reparación de inodoros, instalación de llaves y tuberías. Atención inmediata en emergencias.', rating:4.8, orders:71, avail:'disponible', trust:'plata', mem:'plata' },
  { tpId:8,  catId:2,  bio:'Electricista residencial con manejo de tableros eléctricos, instalación de puntos, cableado y emergencias eléctricas. Trabajo supervisado y con garantía.', rating:4.6, orders:45, avail:'disponible', trust:'bronce', mem:'bronce' },
  { tpId:9,  catId:7,  bio:'Jardinero experto en poda, diseño de jardines, mantenimiento de áreas verdes y control de plagas. Servicio mensual disponible con tarifa especial.', rating:4.7, orders:52, avail:'disponible', trust:'bronce', mem:'bronce' },
  { tpId:10, catId:8,  bio:'Cerrajero profesional con atención inmediata. Apertura de puertas, cambio de chapas, duplicado de llaves y instalación de cerraduras de seguridad.', rating:4.5, orders:30, avail:'disponible', trust:'bronce', mem:'bronce' },
  { tpId:11, catId:11, bio:'Enfermera graduada con 8 años de experiencia. Servicio de enfermería domiciliar, aplicación de inyecciones, toma de signos vitales y cuidado de adultos mayores.', rating:4.9, orders:89, avail:'disponible', trust:'oro', mem:'oro' },
  { tpId:12, catId:6,  bio:'Servicio de limpieza residencial y de oficinas. Especializada en limpieza postconstrucción y deep cleaning. Equipo profesional y productos ecológicos.', rating:4.8, orders:74, avail:'disponible', trust:'plata', mem:'plata' },
  { tpId:13, catId:9,  bio:'Servicio de mudanzas locales y nacionales. Camión propio, embalaje incluido y personal capacitado. Más de 10 años trasladando hogares con cuidado.', rating:4.6, orders:48, avail:'disponible', trust:'bronce', mem:'bronce' },
  { tpId:14, catId:10, bio:'Mantenimiento general del hogar: reparaciones eléctricas menores, plomería básica, pintura y trabajos varios. Un técnico, múltiples soluciones.', rating:4.7, orders:57, avail:'disponible', trust:'bronce', mem:'bronce' },
  { tpId:15, catId:4,  bio:'Carpintero especializado en closets, cocinas integrales y muebles a medida. Acabados de alta calidad en madera sólida y MDF. Visita gratis para cotizar.', rating:4.5, orders:39, avail:'disponible', trust:'bronce', mem:'bronce' },
  { tpId:16, catId:5,  bio:'Pintor con más de 15 años de experiencia. Pintura de casas, bodegas y locales comerciales. Estuco, pintura epóxica y recubrimientos especiales.', rating:4.8, orders:65, avail:'disponible', trust:'plata', mem:'plata' },
  { tpId:17, catId:6,  bio:'Servicio de limpieza para hogares, apartamentos y Airbnb. Limpieza regular y profunda. Horarios flexibles incluyendo fines de semana.', rating:4.6, orders:43, avail:'disponible', trust:'bronce', mem:'bronce' },
  { tpId:18, catId:12, bio:'Mecánico automotriz con taller móvil. Diagnóstico, cambio de aceite, frenos, llantas y reparaciones en sitio. Atención a domicilio o en taller.', rating:4.7, orders:51, avail:'disponible', trust:'bronce', mem:'bronce' },
  { tpId:19, catId:2,  bio:'Electricista industrial y residencial. Instalación de paneles solares, sistemas de UPS y automatización del hogar. Certificado por UTE.', rating:4.5, orders:33, avail:'disponible', trust:'bronce', mem:'bronce' },
  { tpId:20, catId:11, bio:'Cuidadora de adultos mayores y niños. Experiencia en pacientes con movilidad reducida, Alzheimer y recuperación post-operatoria. Referencias verificadas.', rating:4.9, orders:84, avail:'disponible', trust:'oro', mem:'oro' },
  { tpId:21, catId:1,  bio:'Plomero industrial y residencial. Instalación de sistemas de agua caliente, tanques, bombas y tuberías de CPVC. Trabajo garantizado por escrito.', rating:4.8, orders:63, avail:'disponible', trust:'plata', mem:'plata' },
  { tpId:22, catId:7,  bio:'Diseño y mantenimiento de jardines. Decoración con plantas ornamentales, sistemas de riego por goteo y control fitosanitario. Jardines que brillan.', rating:4.6, orders:40, avail:'disponible', trust:'bronce', mem:'bronce' },
  { tpId:23, catId:3,  bio:'Técnico en aire acondicionado certificado por ASHRAE. Instalación de equipos residenciales y comerciales, recarga de gas y mantenimiento preventivo.', rating:4.7, orders:50, avail:'disponible', trust:'bronce', mem:'bronce' },
  { tpId:24, catId:5,  bio:'Pintora especializada en técnicas decorativas: pintura degradé, marmoleado, apliques y murales. Transformo espacios con arte y creatividad.', rating:4.5, orders:31, avail:'disponible', trust:'bronce', mem:'bronce' },
  { tpId:25, catId:8,  bio:'Cerrajero 24/7 con más de 12 años de experiencia. Apertura de autos, cajas fuertes, instalación de cerraduras multipunto y sistemas digitales.', rating:4.6, orders:42, avail:'disponible', trust:'bronce', mem:'bronce' },
  { tpId:26, catId:10, bio:'Técnico en mantenimiento del hogar. Instalación de lámparas, reparación de muebles, pintura de retoque, plomería básica y más. El hombre que lo arregla todo.', rating:4.7, orders:54, avail:'disponible', trust:'bronce', mem:'bronce' },
];

// ─── 25 NEW TECHNICIANS ─────────────────────────────────────────────────────
const NEW_TECHS = [
  // Plomería ──────────────────────────────────────────────────────────────────
  { name:'Wilmer Antonio Díaz', email:'wilmer.plomero@cw.sv', city:'San Salvador', dept:'San Salvador',
    cat:1, rating:4.7, orders:91, trust:'plata', mem:'plata', avail:'disponible',
    bio:'Plomero con 14 años en el mercado. Especialista en reparaciones de emergencia: fugas, tuberías rotas, inodoros tapados. Atención en menos de 1 hora en San Salvador.' },
  { name:'Ernesto Salamanca Paz', email:'ernesto.salamanca@cw.sv', city:'Mejicanos', dept:'San Salvador',
    cat:1, rating:4.5, orders:37, trust:'bronce', mem:'bronce', avail:'disponible',
    bio:'Plomería residencial y reparación de sistemas de agua potable. Trabajo con materiales de primera calidad y presupuesto honesto.' },
  
  // Electricidad ──────────────────────────────────────────────────────────────
  { name:'Marco Tulio Rendón', email:'marco.rendon@cw.sv', city:'Santa Ana', dept:'Santa Ana',
    cat:2, rating:4.9, orders:143, trust:'oro', mem:'oro', avail:'disponible',
    bio:'Electricista máster con 18 años. Instalaciones industriales, residenciales y comerciales. Certificado por CESSA. Diseño de planos eléctricos y presupunto gratuito.' },
  { name:'Byron Josué Merino', email:'byron.merino@cw.sv', city:'Soyapango', dept:'San Salvador',
    cat:2, rating:4.6, orders:62, trust:'bronce', mem:'bronce', avail:'disponible',
    bio:'Electricista residencial. Instalación de tomacorrientes, lámparas, abanicos, intercomunicadores y sistemas de alarma. Trabajo rápido y limpio.' },
  { name:'Yesenia Paola Torres', email:'yesenia.torres@cw.sv', city:'Antiguo Cuscatlán', dept:'La Libertad',
    cat:2, rating:4.8, orders:78, trust:'plata', mem:'plata', avail:'disponible',
    bio:'Técnica electricista graduada con especialidad en domótica y automatización del hogar. Instalación de sistemas de control inteligente, sensores y cámaras de seguridad.' },

  // HVAC ──────────────────────────────────────────────────────────────────────
  { name:'Rolando Estrada Orellana', email:'rolando.hvac@cw.sv', city:'San Salvador', dept:'San Salvador',
    cat:3, rating:4.8, orders:110, trust:'plata', mem:'plata', avail:'disponible',
    bio:'Técnico certificado en HVAC con más de 10 años. Especialista en aires acondicionados Split, Mini-Split y sistemas centrales. Mantenimiento preventivo y correctivo.' },
  { name:'Vladimir Laínez Cruz', email:'vladimir.lainez@cw.sv', city:'San Miguel', dept:'San Miguel',
    cat:3, rating:4.5, orders:29, trust:'bronce', mem:'bronce', avail:'disponible',
    bio:'Técnico en refrigeración y aires acondicionados. Recarga de gas R-22 y R-410A, limpieza de filtros y diagnóstico de equipos. Servicio en el oriente del país.' },

  // Carpintería ───────────────────────────────────────────────────────────────
  { name:'Isaías Mejía Portillo', email:'isaias.carpintero@cw.sv', city:'Santa Tecla', dept:'La Libertad',
    cat:4, rating:4.9, orders:167, trust:'oro', mem:'oro', avail:'disponible',
    bio:'Maestro carpintero con 20 años creando muebles a medida. Cocinas integrales, closets, puertas y ventanas. Trabajo artesanal con garantía de 2 años.' },
  { name:'Leonel Fuentes Ayala', email:'leonel.fuentes@cw.sv', city:'Cuscatancingo', dept:'San Salvador',
    cat:4, rating:4.6, orders:48, trust:'bronce', mem:'bronce', avail:'disponible',
    bio:'Carpintero general: reparación de muebles, instalación de puertas y ventanas, trabajo con madera, MDF y melamina. Presupuesto gratis a domicilio.' },

  // Pintura ───────────────────────────────────────────────────────────────────
  { name:'Mauricio Alvarado Sánchez', email:'mauricio.pintor@cw.sv', city:'Ilopango', dept:'San Salvador',
    cat:5, rating:4.7, orders:85, trust:'plata', mem:'plata', avail:'disponible',
    bio:'Pintor profesional especializado en exteriores e interiores. Aplicación de pintura epóxica para pisos, anticorrosivo y pintura termoplástica. Trabajo con andamio propio.' },
  { name:'Flor de María Guevara', email:'flor.guevara@cw.sv', city:'San Salvador', dept:'San Salvador',
    cat:5, rating:4.8, orders:56, trust:'plata', mem:'plata', avail:'disponible',
    bio:'Especialista en pintura decorativa: texturas, murales, aplicación de stencil y técnicas artísticas. Transformo paredes en obras de arte. Cotización sin costo.' },

  // Limpieza ──────────────────────────────────────────────────────────────────
  { name:'Miriam López Henríquez', email:'miriam.limpieza@cw.sv', city:'San Salvador', dept:'San Salvador',
    cat:6, rating:4.9, orders:234, trust:'diamante', mem:'oro', avail:'disponible',
    bio:'Servicio profesional de limpieza domiciliar desde 2010. Limpieza básica, profunda y mantenimiento semanal. Materiales propios, sin uso de productos tóxicos. Más de 200 hogares satisfechos.' },
  { name:'Patricia Guadalupe Nolasco', email:'patricia.nolasco@cw.sv', city:'Santa Ana', dept:'Santa Ana',
    cat:6, rating:4.7, orders:119, trust:'plata', mem:'plata', avail:'disponible',
    bio:'Limpieza de casas, apartamentos, oficinas y post-mudanza. Atención personalizada y discreta. Disponible de lunes a sábado con horarios flexibles.' },
  { name:'Sandra Elizabeth Méndez', email:'sandra.mendez@cw.sv', city:'Sonsonate', dept:'Sonsonate',
    cat:6, rating:4.6, orders:73, trust:'bronce', mem:'bronce', avail:'disponible',
    bio:'Limpieza general y profunda para el hogar. Limpieza de alfombras, muebles tapizados y vidrios. Excelentes referencias y trabajo garantizado.' },

  // Jardinería ────────────────────────────────────────────────────────────────
  { name:'Alfredo Quintanilla Reyes', email:'alfredo.jardinero@cw.sv', city:'San Salvador', dept:'San Salvador',
    cat:7, rating:4.7, orders:96, trust:'plata', mem:'plata', avail:'disponible',
    bio:'Jardinero paisajista con 15 años de experiencia. Diseño de jardines, instalación de riego automático, poda especializada y control de plagas orgánico.' },
  { name:'Carlos Rubén Monge', email:'carlos.jardin@cw.sv', city:'La Libertad', dept:'La Libertad',
    cat:7, rating:4.5, orders:34, trust:'bronce', mem:'bronce', avail:'disponible',
    bio:'Mantenimiento de jardines residenciales. Corte de césped, poda, limpieza de jardín y aplicación de fertilizantes. Servicio mensual con tarifa económica.' },

  // Cerrajería ────────────────────────────────────────────────────────────────
  { name:'Edwin Mauricio Portillo', email:'edwin.cerrajero@cw.sv', city:'San Salvador', dept:'San Salvador',
    cat:8, rating:4.8, orders:128, trust:'plata', mem:'plata', avail:'disponible',
    bio:'Cerrajero 24 horas. Apertura de puertas y autos sin daños, cambio de chapas y cerraduras, duplicado de llaves y llaves maestras. Respuesta en 20 minutos.' },

  // Mudanzas ──────────────────────────────────────────────────────────────────
  { name:'Franklin Oswaldo Flores', email:'franklin.mudanzas@cw.sv', city:'San Salvador', dept:'San Salvador',
    cat:9, rating:4.6, orders:87, trust:'bronce', mem:'bronce', avail:'disponible',
    bio:'Empresa familiar de mudanzas con 12 años. Camión de 5 toneladas, embalaje incluido y personal de 3-4 personas. Mudanzas locales, departamentales y nacionales.' },
  { name:'Ramiro Chávez Amaya', email:'ramiro.mudanzas@cw.sv', city:'Soyapango', dept:'San Salvador',
    cat:9, rating:4.4, orders:41, trust:'bronce', mem:'bronce', avail:'disponible',
    bio:'Servicio de flete y mudanzas. Camioneta pick-up para traslados pequeños. Rápido, económico y cuidadoso con tus pertenencias.' },

  // Reparaciones ──────────────────────────────────────────────────────────────
  { name:'Gilberto Erazo Landaverde', email:'gilberto.repairs@cw.sv', city:'San Salvador', dept:'San Salvador',
    cat:10, rating:4.8, orders:147, trust:'plata', mem:'plata', avail:'disponible',
    bio:'Técnico handy man con más de 18 años. Reparaciones eléctricas, plomería básica, albañilería, pintura y más. El técnico todo en uno que tu hogar necesita.' },
  { name:'Douglas Moreira Sánchez', email:'douglas.repairs@cw.sv', city:'Antiguo Cuscatlán', dept:'La Libertad',
    cat:10, rating:4.6, orders:59, trust:'bronce', mem:'bronce', avail:'disponible',
    bio:'Reparaciones del hogar: enchufes, lámparas, grifos, puertas, muebles y más. Presupuesto transparente y trabajo garantizado. Disponible fines de semana.' },

  // Salud y Cuidados ──────────────────────────────────────────────────────────
  { name:'Claudia Beatriz Aparicio', email:'claudia.salud@cw.sv', city:'San Salvador', dept:'San Salvador',
    cat:11, rating:4.9, orders:112, trust:'diamante', mem:'oro', avail:'disponible',
    bio:'Licenciada en Enfermería con especialidad en cuidados paliativos. Inyecciones, curaciones, nebulizaciones, toma de muestras y acompañamiento médico. 10 años de experiencia.' },
  { name:'Roxana Ivette Castillo', email:'roxana.niñera@cw.sv', city:'Santa Tecla', dept:'La Libertad',
    cat:11, rating:4.8, orders:78, trust:'plata', mem:'plata', avail:'disponible',
    bio:'Niñera certificada con experiencia en cuidado de bebés y niños hasta 12 años. Actividades educativas, comidas balanceadas y reporte a los padres. Disponible día y noche.' },
  { name:'Jessica Paola Recinos', email:'jessica.cuido@cw.sv', city:'Mejicanos', dept:'San Salvador',
    cat:11, rating:4.7, orders:54, trust:'bronce', mem:'bronce', avail:'disponible',
    bio:'Cuidadora de adultos mayores con 5 años de experiencia. Acompañamiento, aseo personal, medicación y actividades recreativas. Servicio por horas, días o de planta.' },

  // Mecánica ──────────────────────────────────────────────────────────────────
  { name:'Josué Armando Herrera', email:'josue.mecanico@cw.sv', city:'San Salvador', dept:'San Salvador',
    cat:12, rating:4.7, orders:103, trust:'plata', mem:'plata', avail:'disponible',
    bio:'Mecánico automotriz con taller propio y servicio a domicilio. Diagnóstico computarizado, cambio de aceite, frenos, clutch, amortiguadores y más. 15 años en el oficio.' },
  { name:'Elías Rafael Bonilla', email:'elias.mecanico@cw.sv', city:'Santa Ana', dept:'Santa Ana',
    cat:12, rating:4.5, orders:45, trust:'bronce', mem:'bronce', avail:'disponible',
    bio:'Mecánico general con experiencia en motores a gasolina y diésel. Reparación de transmisiones, sistema eléctrico del auto y chequeos generales. Precios competitivos.' },
];

async function main() {
  try {
    // ── 1. Add missing services for Salud (11) and Mecánica (12) ─────────────
    console.log('Agregando servicios faltantes...');
    const svcs11 = [
      ['Inyecciones y vacunas', 11], ['Cuidado adulto mayor', 11],
      ['Curación de heridas', 11],  ['Niñera por horas', 11],
    ];
    const svcs12 = [
      ['Cambio de aceite', 12], ['Revisión de frenos', 12],
      ['Diagnóstico general', 12], ['Cambio de llantas', 12],
    ];
    const allNewSvcs = [...svcs11, ...svcs12];
    for (const [name, catId] of allNewSvcs) {
      await run(`INSERT OR IGNORE INTO services(name, category_id, is_active) VALUES(?,?,1)`, [name, catId]);
    }

    // Fetch service IDs for cat 11 and 12
    const svcRows11 = await all(`SELECT id FROM services WHERE category_id=11`);
    const svcRows12 = await all(`SELECT id FROM services WHERE category_id=12`);
    CAT_SERVICES[11] = svcRows11.map(r => r.id);
    CAT_SERVICES[12] = svcRows12.map(r => r.id);
    console.log('Servicios cat 11:', CAT_SERVICES[11]);
    console.log('Servicios cat 12:', CAT_SERVICES[12]);

    // ── 2. Update existing technicians with bios + technician_services ────────
    console.log('Actualizando técnicos existentes...');
    for (const t of EXISTING_UPDATES) {
      const tp = await get('SELECT * FROM technician_profiles WHERE id=?', [t.tpId]);
      if (!tp) { console.log('  TP', t.tpId, 'not found, skipping'); continue; }

      await run(`UPDATE technician_profiles SET
        bio=?, average_rating=?, rating_count=?, completed_orders=?,
        availability_status=?, trust_level=?, membership_level=?, membership_type=?,
        updated_at=CURRENT_TIMESTAMP
        WHERE id=?`,
        [t.bio, t.rating, rnd(10,80), t.orders, t.avail, t.trust, t.mem, t.mem==='bronce'?'basica':'premium', t.tpId]
      );
      const svcIds = CAT_SERVICES[t.catId] || [];
      for (const sid of svcIds) {
        await run(`INSERT OR IGNORE INTO technician_services(technician_id, service_id) VALUES(?,?)`, [t.tpId, sid]);
      }
      console.log('  ✓ Updated TP', t.tpId, '-', t.bio.slice(0,40));
    }

    // ── 3. Insert 25 new technicians ──────────────────────────────────────────
    console.log('\nInsertando nuevos técnicos...');
    const HASH = await bcrypt.hash('Tech2026!', 10);

    for (const t of NEW_TECHS) {
      // Check if email already exists
      const existing = await get('SELECT id FROM users WHERE email=?', [t.email]);
      if (existing) { console.log('  SKIP (exists):', t.email); continue; }

      // Insert user
      const ur = await run(
        `INSERT INTO users(email, password_hash, role, status, created_at) VALUES(?,?,'technician','active',CURRENT_TIMESTAMP)`,
        [t.email, HASH]
      );
      const userId = ur.lastID;

      // Insert technician_profile
      const ratingCount = rnd(8, 90);
      const pr = await run(
        `INSERT INTO technician_profiles(user_id, full_name, bio, city, department, kyc_status,
          average_rating, rating_count, completed_orders, availability_status,
          trust_level, membership_level, membership_type, created_at)
         VALUES(?,?,?,?,?,'approved',?,?,?,?,?,?,?,CURRENT_TIMESTAMP)`,
        [userId, t.name, t.bio, t.city, t.dept,
         t.rating, ratingCount, t.orders, t.avail,
         t.trust, t.mem, t.mem==='bronce'?'basica':'premium']
      );
      const tpId = pr.lastID;

      // Link services
      const svcIds = CAT_SERVICES[t.cat] || [];
      for (const sid of svcIds) {
        await run(`INSERT OR IGNORE INTO technician_services(technician_id, service_id) VALUES(?,?)`, [tpId, sid]);
      }

      console.log('  ✓ Inserted:', t.name, `(cat ${t.cat}, ${t.city})`);
    }

    // ── 4. Verify ─────────────────────────────────────────────────────────────
    const total = await get('SELECT COUNT(*) as c FROM technician_profiles WHERE kyc_status="approved"');
    const linked = await get('SELECT COUNT(DISTINCT technician_id) as c FROM technician_services');
    console.log(`\n✅ Total técnicos aprobados: ${total.c}`);
    console.log(`✅ Técnicos con servicios vinculados: ${linked.c}`);

  } catch(err) {
    console.error('ERROR:', err);
  } finally {
    db.close();
  }
}

main();
