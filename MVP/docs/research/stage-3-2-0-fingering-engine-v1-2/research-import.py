"""Read bounded MusicXML/MXL input without resolving external entities."""
import json
import sys
import zipfile
from pathlib import Path

from lxml import etree

LIMIT = 16 * 1024 * 1024


def parse(raw):
    root = etree.fromstring(raw, etree.XMLParser(resolve_entities=False, no_network=True))
    dtd = root.getroottree().docinfo.internalDTD
    if dtd is not None and dtd.entities():
        raise ValueError("XML entity declarations are not supported")
    return root


def read_entry(archive, name):
    if archive.getinfo(name).file_size > LIMIT:
        raise ValueError("MXL entry exceeds size limit")
    return archive.read(name)


def load(source):
    if source.stat().st_size > LIMIT:
        raise ValueError("Input exceeds size limit")
    if source.suffix.lower() == ".mxl":
        with zipfile.ZipFile(source) as archive:
            container = parse(read_entry(archive, "META-INF/container.xml"))
            rootfiles = container.xpath("//*[local-name()='rootfile']")
            if not rootfiles:
                raise ValueError("MXL has no rootfile")
            return parse(read_entry(archive, rootfiles[0].attrib["full-path"]))
    return parse(source.read_bytes())


def project(element):
    children = [project(child) for child in element if isinstance(child.tag, str)]
    return [etree.QName(element).localname, dict(element.attrib),
            "".join(element.itertext()) if not children else "", children]


if __name__ == "__main__":
    root = load(Path(sys.argv[1]))
    if etree.QName(root).localname != "score-partwise":
        raise ValueError("Expected score-partwise")
    print(json.dumps(project(root)))
