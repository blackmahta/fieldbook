import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { FIELD_ZOOM, hasCoords } from '../utils/geo.js';
import { formatPrice } from '../utils/format.js';
import { TILES, pinIcon } from './mapIcon.js';

// Карта одного поля: маркер и всплывающая карточка (название, адрес, цена).
// Если координат нет, вместо карты показывается аккуратная заглушка.
export default function FieldMap({ field, height = 320 }) {
  const ref = useRef(null);
  const { latitude, longitude, name, address, pricePerHour } = field;
  const ok = hasCoords(latitude, longitude);

  useEffect(() => {
    if (!ok || !ref.current) return undefined;
    const pos = [Number(latitude), Number(longitude)];

    const map = L.map(ref.current, { scrollWheelZoom: false }).setView(pos, FIELD_ZOOM);
    L.tileLayer(TILES.url, TILES.options).addTo(map);

    // Содержимое попапа собирается через textContent: название и адрес вводят пользователи.
    const box = document.createElement('div');
    box.className = 'map-popup';
    const title = document.createElement('strong');
    title.textContent = name;
    const addr = document.createElement('span');
    addr.textContent = address;
    const price = document.createElement('em');
    price.textContent = `${formatPrice(pricePerHour)} / час`;
    box.append(title, addr, price);

    L.marker(pos, { icon: pinIcon, title: name, alt: name }).addTo(map).bindPopup(box).openPopup();

    // Если контейнер менял размер после появления (например, при перестройке макета)
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(ref.current);
    return () => { ro.disconnect(); map.remove(); };
  }, [ok, latitude, longitude, name, address, pricePerHour]);

  if (!ok) {
    return (
      <div className="map-empty" style={{ height }} role="note">
        <span className="map-empty__icon" aria-hidden="true">⌖</span>
        <strong>Расположение пока не указано</strong>
        <span className="muted small">Владелец ещё не отметил точку на карте</span>
      </div>
    );
  }
  return <div ref={ref} className="map" style={{ height }} role="region" aria-label={`Карта: ${name}`} />;
}
