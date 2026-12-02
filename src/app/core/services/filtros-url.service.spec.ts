import {
  EsquemaFiltrosUrl,
  FiltrosUrlService,
  leerEstadoFiltros,
  normalizarPagina,
  numeroEstado,
  serializarEstadoFiltros,
  textoEstado
} from './filtros-url.service';

describe('FiltrosUrlService (funciones puras)', () => {

  const esquema: EsquemaFiltrosUrl = {
    q: { tipo: 'string' },
    tipo: { tipo: 'string', opciones: ['a', 'b'] },
    cant: { tipo: 'number', opciones: [1, 2] },
    pagina: { tipo: 'number' }
  };

  it('lee los valores válidos del esquema', () => {
    const estado = leerEstadoFiltros(
      { q: 'hola', tipo: 'a', cant: '2', pagina: '3' },
      esquema
    );
    expect(estado['q']).toBe('hola');
    expect(estado['tipo']).toBe('a');
    expect(estado['cant']).toBe(2);
    expect(estado['pagina']).toBe(3);
  });

  it('descarta los parámetros ausentes o vacíos (sin filtro)', () => {
    const estado = leerEstadoFiltros({ q: '', tipo: null }, esquema);
    expect(estado['q']).toBeNull();
    expect(estado['tipo']).toBeNull();
    expect(estado['cant']).toBeNull();
    expect(estado['pagina']).toBeNull();
  });

  it('descarta valores fuera de las opciones permitidas', () => {
    const estado = leerEstadoFiltros({ tipo: 'xyz', cant: '9' }, esquema);
    expect(estado['tipo']).toBeNull();
    expect(estado['cant']).toBeNull();
  });

  it('descarta números no convertibles', () => {
    const estado = leerEstadoFiltros({ pagina: 'abc' }, esquema);
    expect(estado['pagina']).toBeNull();
  });

  it('toma el primer valor si el parámetro se repite', () => {
    const estado = leerEstadoFiltros({ q: ['uno', 'dos'] }, esquema);
    expect(estado['q']).toBe('uno');
  });

  it('serializa omitiendo los valores en su valor por defecto', () => {
    const params = serializarEstadoFiltros({
      q: 'hola', tipo: null, cant: null, pagina: null
    });
    expect(params).toEqual({ q: 'hola' });
  });

  it('serializa los números como texto', () => {
    const params = serializarEstadoFiltros({ pagina: 4 });
    expect(params['pagina']).toBe('4');
  });

  it('normalizarPagina devuelve enteros >= 1', () => {
    expect(normalizarPagina(null)).toBe(1);
    expect(normalizarPagina(0)).toBe(1);
    expect(normalizarPagina(-2)).toBe(1);
    expect(normalizarPagina(3.9)).toBe(3);
    expect(normalizarPagina(5)).toBe(5);
  });

  it('textoEstado/numeroEstado extraen valores con el tipo correcto', () => {
    const estado = leerEstadoFiltros({ q: 'x', pagina: '2' }, esquema);
    expect(textoEstado(estado, 'q')).toBe('x');
    expect(numeroEstado(estado, 'pagina')).toBe(2);
    expect(textoEstado(estado, 'pagina')).toBeNull();
    expect(numeroEstado(estado, 'q')).toBeNull();
    expect(textoEstado(estado, 'inexistente')).toBeNull();
  });
});

describe('FiltrosUrlService (escritura en la URL)', () => {

  const esquema: EsquemaFiltrosUrl = {
    q: { tipo: 'string' },
    tipo: { tipo: 'string', opciones: ['a', 'b'] }
  };

  let service: FiltrosUrlService;
  let router: { navigate: jasmine.Spy };
  let ruta: any;

  /** Crea una ruta cuya URL actual es el objeto indicado. */
  function rutaCon(queryParams: Record<string, string>): any {
    return {
      snapshot: {
        queryParamMap: {
          get: (clave: string) => queryParams[clave] ?? null
        }
      }
    };
  }

  beforeEach(() => {
    router = { navigate: jasmine.createSpy('navigate') };
    service = new FiltrosUrlService(router as any);
    ruta = rutaCon({});
  });

  it('leer() restaura el estado desde los query params de la ruta', () => {
    ruta = rutaCon({ q: 'hola', tipo: 'a' });
    const estado = service.leer(ruta, esquema);
    expect(estado['q']).toBe('hola');
    expect(estado['tipo']).toBe('a');
  });

  it('escribir() navega con replaceUrl cuando la URL no coincide', () => {
    service.escribir(ruta, esquema, { q: 'hola', tipo: null });
    expect(router.navigate).toHaveBeenCalledWith(
      [],
      jasmine.objectContaining({
        queryParams: { q: 'hola' },
        replaceUrl: true
      })
    );
  });

  it('escribir() no navega si la URL ya representa el estado', () => {
    ruta = rutaCon({ q: 'hola' });
    service.escribir(ruta, esquema, { q: 'hola', tipo: null });
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('escribir() limpia de la URL un parámetro inválido', () => {
    ruta = rutaCon({ tipo: 'xyz' });
    service.escribir(ruta, esquema, { q: null, tipo: null });
    expect(router.navigate).toHaveBeenCalledWith(
      [],
      jasmine.objectContaining({ queryParams: {} })
    );
  });

  it('escribirBusqueda() escribe con debounce', () => {
    jasmine.clock().install();
    try {
      service.escribirBusqueda(ruta, esquema, { q: 'hola' });
      expect(router.navigate).not.toHaveBeenCalled();
      jasmine.clock().tick(300);
      expect(router.navigate).toHaveBeenCalledTimes(1);
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('escribir() cancela la escritura de búsqueda pendiente', () => {
    jasmine.clock().install();
    try {
      service.escribirBusqueda(ruta, esquema, { q: 'pendiente' });
      service.escribir(ruta, esquema, { q: 'inmediato' });
      jasmine.clock().tick(300);
      expect(router.navigate).toHaveBeenCalledTimes(1);
      expect(router.navigate.calls.mostRecent().args[1]['queryParams'])
        .toEqual({ q: 'inmediato' });
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('cancelar() descarta la escritura de búsqueda pendiente', () => {
    jasmine.clock().install();
    try {
      service.escribirBusqueda(ruta, esquema, { q: 'hola' });
      service.cancelar();
      jasmine.clock().tick(300);
      expect(router.navigate).not.toHaveBeenCalled();
    } finally {
      jasmine.clock().uninstall();
    }
  });
});
