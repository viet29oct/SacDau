from pathlib import Path

from qgis.core import QgsProcessingProvider
from qgis.PyQt.QtGui import QIcon

from .algorithms.service_area import ServiceAreaAlgorithm


class ServiceAreaProvider(QgsProcessingProvider):
    def loadAlgorithms(self):
        self.addAlgorithm(ServiceAreaAlgorithm())

    def id(self):
        return 'vungphucvu'

    def name(self):
        return 'Vùng phục vụ'

    def longName(self):
        return 'Vùng phục vụ ngành điện'

    def icon(self):
        return QIcon(str(Path(__file__).parent / 'icon.svg'))
