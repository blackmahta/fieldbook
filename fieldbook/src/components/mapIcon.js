import L from 'leaflet';
import { MAP_ATTRIBUTION, MAP_TILE_URL } from '../config.js';

// Маркер рисуется CSS-ом (див-иконка), поэтому не нужны картинки Leaflet,
// которые в Vite обычно теряются из-за путей к файлам.
export const pinIcon = L.divIcon({
  className: 'map-pin',
  html: '<span class="map-pin__dot"></span>',
  iconSize: [30, 40],
  iconAnchor: [15, 38],
  popupAnchor: [0, -34],
});

// Подложка карты (адрес и подпись задаются в src/config.js через переменные окружения).
// Подпись об авторстве обязательна по лицензии OpenStreetMap.
export const TILES = {
  url: MAP_TILE_URL,
  options: { maxZoom: 19, attribution: MAP_ATTRIBUTION },
};
