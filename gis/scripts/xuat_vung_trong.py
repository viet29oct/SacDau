"""Xuất vùng trống của 46 trạm sạc OSM ra GeoJSON cho bản đồ web SacDau (#28).

Chạy bằng Python của QGIS, ở thư mục gốc repo:

    python-qgis-ltr.bat gis/scripts/xuat_vung_trong.py "<thư mục Data Goc của bộ dữ liệu môn>"

Ghi gis/data/vung_trong.geojson và chép đè frontend/public/vung_trong.geojson.
"""

import shutil
import sys
from pathlib import Path

from qgis.core import QgsApplication, QgsCoordinateTransformContext, QgsVectorFileWriter

REPO = Path(__file__).resolve().parents[2]
GOC = Path(sys.argv[1])
RADIUS = 3000

qgs = QgsApplication([], False)
qgs.initQgis()
sys.path.append(str(Path(QgsApplication.prefixPath()) / 'python/plugins'))
sys.path.insert(0, str(REPO / 'gis'))

import processing  # noqa: E402
from processing.core.Processing import Processing  # noqa: E402
from vung_phuc_vu.provider import ServiceAreaProvider  # noqa: E402

Processing.initialize()
# Giữ tham chiếu, không thì provider bị thu hồi và createInstance() lỗi
PROVIDER = ServiceAreaProvider()
QgsApplication.processingRegistry().addProvider(PROVIDER)

res = processing.run('vungphucvu:service_area', {
    'UNITS': str(REPO / 'gis/data/stations_osm.geojson'),
    'CUSTOMERS': str(GOC / 'DuLieuNenDiaLy/HaTangDanCu/DiaDanhDanCu.shp'),
    'STUDY_AREA': str(GOC / 'DuLieuNenDiaLy/BienGioiDiaGioi/KhuVucNghienCuu.shp'),
    'RADIUS': RADIUS, 'WORK_CRS': 'EPSG:32648',
    'OUTPUT_AREAS': 'memory:', 'OUTPUT_SERVED': 'memory:',
    'OUTPUT_UNSERVED': 'memory:', 'OUTPUT_GAPS': 'memory:'})
print(f'{res["SERVED_CUSTOMERS"]}/{res["TOTAL_CUSTOMERS"]} làng được phục vụ, '
      f'vùng trống {res["GAP_AREA_KM2"]} km²')

# Plugin trả vùng trống thành một đối tượng gộp; tách ra để tooltip trên web
# hiện diện tích từng mảnh. Diện tích tính ở 32648 trước khi đổi sang độ.
gaps = processing.run('native:multiparttosingleparts', {
    'INPUT': res['OUTPUT_GAPS'], 'OUTPUT': 'memory:'})['OUTPUT']
gaps = processing.run('native:refactorfields', {
    'INPUT': gaps,
    'FIELDS_MAPPING': [
        {'expression': '@row_number', 'name': 'id', 'type': 2, 'length': 0, 'precision': 0},
        {'expression': 'round(area($geometry) / 1000000, 3)', 'name': 'dt_km2', 'type': 6,
         'length': 12, 'precision': 3},
    ],
    'OUTPUT': 'memory:'})['OUTPUT']
gaps = processing.run('native:reprojectlayer', {
    'INPUT': gaps, 'TARGET_CRS': 'EPSG:4326', 'OUTPUT': 'memory:'})['OUTPUT']

out = REPO / 'gis/data/vung_trong.geojson'
opts = QgsVectorFileWriter.SaveVectorOptions()
opts.driverName = 'GeoJSON'
opts.layerOptions = ['RFC7946=YES', 'COORDINATE_PRECISION=6']
err = QgsVectorFileWriter.writeAsVectorFormatV3(gaps, str(out), QgsCoordinateTransformContext(), opts)
if err[0] != QgsVectorFileWriter.NoError:
    sys.exit(f'Lỗi ghi {out}: {err[1]}')

areas = sorted((f['dt_km2'] for f in gaps.getFeatures()), reverse=True)
print(f'{len(areas)} mảnh, tổng {sum(areas):.3f} km², lớn nhất {areas[:5]}')
shutil.copyfile(out, REPO / 'frontend/public/vung_trong.geojson')
print('Đã ghi', out, 'và chép sang frontend/public/vung_trong.geojson')
