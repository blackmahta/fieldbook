import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { BISHKEK_CENTER, DEFAULT_ZOOM, FIELD_ZOOM, hasCoords } from '../utils/geo.js';
import { TILES, pinIcon } from './mapIcon.js';

// Выбор точки: клик по карте ставит маркер, маркер можно перетащить.
// value: { lat, lng } или null; onChange({ lat, lng }) вызывается при клике и перетаскивании.
export default function MapPicker({ value, onChange, height = 320 }) {
  const ref = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const onChangeRef = useRef(onChange);
  // Свежий onChange кладём в ref после рендера, чтобы карта не пересоздавалась при каждом рендере формы
  useEffect(() => { onChangeRef.current = onChange; });

  const lat = value?.lat;
  const lng = value?.lng;
  const ok = hasCoords(lat, lng);

  // Создаём карту один раз
  useEffect(() => {
    const start = ok ? [Number(lat), Number(lng)] : BISHKEK_CENTER;
    const map = L.map(ref.current, { scrollWheelZoom: false }).setView(start, ok ? FIELD_ZOOM : DEFAULT_ZOOM);
    L.tileLayer(TILES.url, TILES.options).addTo(map);
    mapRef.current = map;

    const place = (latlng) => {
      const next = { lat: Number(latlng.lat.toFixed(6)), lng: Number(latlng.lng.toFixed(6)) };
      onChangeRef.current(next);
    };
    map.on('click', (e) => place(e.latlng));

    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(ref.current);
    return () => { ro.disconnect(); map.remove(); mapRef.current = null; markerRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- карта создаётся один раз, дальше маркер двигает следующий эффект
  }, []);

  // Маркер следует за значением
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!ok) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }
    const pos = [Number(lat), Number(lng)];
    if (markerRef.current) {
      markerRef.current.setLatLng(pos);
    } else {
      const m = L.marker(pos, { icon: pinIcon, draggable: true, title: 'Точка поля' }).addTo(map);
      m.on('dragend', () => {
        const p = m.getLatLng();
        onChangeRef.current({ lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)) });
      });
      markerRef.current = m;
    }
    if (!map.getBounds().contains(pos)) map.panTo(pos);
  }, [ok, lat, lng]);

  return (
    <div>
      <div ref={ref} className="map map--picker" style={{ height }} role="application" aria-label="Карта: нажмите, чтобы отметить расположение поля" />
      <p className="map-hint small muted">
        {ok
          ? `Точка: ${Number(lat).toFixed(6)}, ${Number(lng).toFixed(6)}. Перетащите маркер или нажмите в другом месте.`
          : 'Нажмите на карту, чтобы отметить, где находится поле.'}
      </p>
    </div>
  );
}
