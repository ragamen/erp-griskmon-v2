import React, { createContext, useState, useEffect } from 'react';

export const AppContext = createContext();

const TASA_FALLBACK = 36.84;
const API_URL = '';

export const EMPTY_APP_CONTEXT = {
  tasaBCV: TASA_FALLBACK,
  fechaTasa: '',
  loading: true,
  inquilino: null,
  usuario: null,
  login: async () => {},
  loginAdmin: async () => {},
  loginInterno: async () => {},
  loginSeniat: async () => {},
  logout: () => {},
};

export const AppProvider = ({ children }) => {
  const [tasaBCV, setTasaBCV] = useState(TASA_FALLBACK);
  const [fechaTasa, setFechaTasa] = useState('');
  const [loading, setLoading] = useState(true);

  // 1. Inquilino (Portal 1 o Admin SaaS)
  const [inquilino, setInquilino] = useState(() => {
    const saved = sessionStorage.getItem('griskmon_inquilino');
    return saved ? JSON.parse(saved) : null;
  });

  // 2. Usuario Interno (Portal 2 / Cajero / Mesonero / Dueño)
  const [usuarioInterno, setUsuarioInterno] = useState(() => {
    const saved = sessionStorage.getItem('griskmon_usuario_interno');
    return saved ? JSON.parse(saved) : null;
  });

  // Cargar la tasa BCV oficial más reciente al montar
  useEffect(() => {
    const fetchTasa = async () => {
      try {
        const res = await fetch(`${API_URL}/api/tasas/hoy`);
        const data = await res.json();
        if (data.monto_tasa) {
          setTasaBCV(parseFloat(data.monto_tasa));
          setFechaTasa(data.fecha_vigencia?.split('T')[0] ?? '');
        }
      } catch {
        console.warn('[BCV Context] Usando tasa fallback por defecto.');
      } finally {
        setLoading(false);
      }
    };
    fetchTasa();
  }, []);

  const buscarEmpresaPorRif = async (rif) => {
    const res = await fetch(`${API_URL}/api/admin/suscriptores`);
    const list = await res.json();
    const empresa = list.find(s => s.rif.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() ===
      rif.replace(/[^a-zA-Z0-9]/g, '').toLowerCase());

    if (!empresa) throw new Error('RIF de empresa no registrado.');
    if (!empresa.activo) throw new Error('Esta suscripción ha sido suspendida.');

    return empresa;
  };

  const construirSesionTenant = (empresa, portal) => ({
    rif: empresa.rif,
    nombre: empresa.nombre_empresa,
    nombre_empresa: empresa.nombre_empresa,
    industria: empresa.industria,
    modulos: empresa.modulos ?? ['General'],
    tipo_contribuyente: empresa.tipo_contribuyente || 'Ordinario',
    esAdmin: false,
    portal,
  });

  // ── Portal 1: Login del Dueño (Acceso directo por RIF) ──
  const login = async (rif, password) => {
    const empresa = await buscarEmpresaPorRif(rif);
    
    // El dueño se loguea en el backend validando contra el RIF en la tabla usuarios_internos
    const resLogin = await fetch(`${API_URL}/api/usuarios/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-tenant-rif': empresa.rif },
      body: JSON.stringify({ usuario: empresa.rif, password })
    });

    if (!resLogin.ok) {
      throw new Error('Contraseña del Dueño incorrecta para este RIF.');
    }

    const datosUsuario = await resLogin.json();

    const sesion = construirSesionTenant(empresa, 'dueño');
    sessionStorage.setItem('griskmon_inquilino', JSON.stringify(sesion));
    sessionStorage.setItem('griskmon_usuario_interno', JSON.stringify(datosUsuario));
    
    setInquilino(sesion);
    setUsuarioInterno(datosUsuario);
    return { sesion, usuario: datosUsuario };
  };

  // ── Portal 2: Login de Cajeros / Personal Interno ──
  const loginInterno = async (rif, usuario, password) => {
    const empresa = await buscarEmpresaPorRif(rif);

    const resLogin = await fetch(`${API_URL}/api/usuarios/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-tenant-rif': empresa.rif },
      body: JSON.stringify({ usuario, password })
    });

    if (!resLogin.ok) {
      const errJson = await resLogin.json().catch(() => ({}));
      throw new Error(errJson.error || 'Credenciales de usuario inválidas.');
    }

    const datosUsuario = await resLogin.json();

    const sesion = construirSesionTenant(empresa, 'servicio');
    sessionStorage.setItem('griskmon_inquilino', JSON.stringify(sesion));
    sessionStorage.setItem('griskmon_usuario_interno', JSON.stringify(datosUsuario));
    
    setInquilino(sesion);
    setUsuarioInterno(datosUsuario);
    return { sesion, usuario: datosUsuario };
  };

  // ── Portal 3: Acceso Fiscal Bloqueado SENIAT ──
  const loginSeniat = async (rif, password) => {
    const empresa = await buscarEmpresaPorRif(rif);

    const resLogin = await fetch(`${API_URL}/api/usuarios/login-seniat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-tenant-rif': empresa.rif },
      body: JSON.stringify({ password })
    });

    if (!resLogin.ok) {
      const errJson = await resLogin.json().catch(() => ({}));
      throw new Error(errJson.error || 'Clave fiscal SENIAT inválida.');
    }

    const datosUsuario = await resLogin.json();
    const sesion = construirSesionTenant(empresa, 'seniat');

    sessionStorage.setItem('griskmon_inquilino', JSON.stringify(sesion));
    sessionStorage.setItem('griskmon_usuario_interno', JSON.stringify(datosUsuario));
    
    setInquilino(sesion);
    setUsuarioInterno(datosUsuario);
    return { sesion, usuario: datosUsuario };
  };

  // ── SuperAdministrador Scope ──
  const loginAdmin = async (password) => {
    const res = await fetch(`${API_URL}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });

    if (!res.ok) {
      throw new Error('Contraseña del SuperAdministrador incorrecta.');
    }

    const sesion = {
      rif:       'ADMIN',
      nombre:    'SuperAdmin Global',
      nombre_empresa: 'SuperAdmin Global',
      industria: 'Admin',
      modulos:   ['admin'],
      esAdmin:   true,
      portal:    'admin',
    };

    sessionStorage.setItem('griskmon_inquilino', JSON.stringify(sesion));
    setInquilino(sesion);
    setUsuarioInterno(null);
    sessionStorage.removeItem('griskmon_usuario_interno');
  };

  const logout = () => {
    sessionStorage.removeItem('griskmon_inquilino');
    sessionStorage.removeItem('griskmon_usuario_interno');
    setInquilino(null);
    setUsuarioInterno(null);
  };

  const usuario = usuarioInterno
    ? {
        id: usuarioInterno.id,
        nombre: usuarioInterno.nombre_completo,
        usuario: usuarioInterno.usuario,
        rol: usuarioInterno.rol,
        centro_costo: usuarioInterno.centro_costo,
        activo: usuarioInterno.activo,
      }
    : {
        nombre: inquilino?.rif ?? 'SISTEMA',
        rol: inquilino?.esAdmin ? 'Admin' : 'Dueño',
        centro_costo: 'Global',
      };

  return (
    <AppContext.Provider value={{
      tasaBCV, 
      fechaTasa, 
      loading,
      inquilino, 
      usuario,
      login, 
      loginAdmin, 
      loginInterno, 
      loginSeniat, 
      logout,
    }}>
      {children}
    </AppContext.Provider>
  );
};
