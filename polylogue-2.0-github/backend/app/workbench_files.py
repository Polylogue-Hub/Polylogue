import csv
import io
import json
import mimetypes
import os
import re
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path, PurePosixPath
from threading import Lock, Timer
from xml.etree import ElementTree


UPLOAD_LIMIT = 24 * 1024 * 1024
ZIP_LIMIT = 240 * 1024 * 1024
PDFIUM_LOCK = Lock()
FILE_KINDS = {
    "text": "txt md markdown log rst py js jsx ts tsx css html xml yaml yml ini toml sql svg",
    "data": "json csv tsv", "pdf": "pdf", "doc": "docx doc",
    "sheet": "xlsx xls", "slides": "pptx ppt",
    "image": "jpg jpeg png webp gif heic heif bmp tif tiff",
    "audio": "mp3 wav m4a aac ogg flac",
    "video": "mp4 mov webm m4v",
    "archive": "zip 7z rar",
}
KINDS = {ext: kind for kind, values in FILE_KINDS.items() for ext in values.split()}


def clean_name(name):
    name = name.replace("\\", "/").split("/")[-1]
    return "".join(char for char in name if char.isprintable())[:160] or "文件"


def file_kind(name):
    ext = Path(name).suffix.lower().lstrip(".")
    return ext, KINDS.get(ext, "other")


def record(name, owner, room, file_id, shared, size, created, from_archive=None):
    ext, kind = file_kind(name)
    return dict(id=file_id, session_id=room, name=name, ext=ext, kind=kind,
                mime=mimetypes.guess_type(name)[0] or "application/octet-stream", size=size,
                uploader_id=owner["id"], uploader_name=owner["name"], created_at=created, shared=shared,
                status="parsing", progress=None, error=None, processing=None, preview_url=None,
                summary=None, text=None, table=None, outline=None, transcript=None, entries=None, meta={},
                from_archive=from_archive)


def read_text(data):
    for encoding in ("utf-8-sig", "utf-16") if data.startswith((b"\xff\xfe", b"\xfe\xff")) else ("utf-8-sig", "gb18030"):
        try:
            text = data.decode(encoding)
            if "\0" not in text:
                return text
        except UnicodeError:
            pass
    raise ValueError("无法识别文本编码")


def archive_path(name):
    path = PurePosixPath(name)
    return bool(name and path.as_posix() == name and not path.is_absolute() and ".." not in path.parts
                and "\\" not in name and ":" not in name and all(c.isprintable() for c in name))


def zip_items(package):
    entries = package.infolist()
    if len(entries) > 1500 or sum(item.file_size for item in entries) > ZIP_LIMIT:
        raise ValueError("压缩包展开后超出大小或条目限制")
    if len({item.filename.rstrip("/") for item in entries}) != len(entries):
        raise ValueError("压缩包包含重复路径")
    return entries


def archive_tool():
    tool = shutil.which("7z") or shutil.which("7zz")
    existing = Path(r"C:\Program Files\7-Zip\7z.exe")
    return tool or (str(existing) if existing.is_file() else None)


def bounded_output(command, limit, timeout):
    with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          stdin=subprocess.DEVNULL) as process:
        timer = Timer(timeout, process.kill)
        timer.start()
        try:
            data = process.stdout.read(limit + 1)
            if len(data) > limit or process.wait() != 0:
                raise ValueError("文件处理失败或输出超出大小限制")
            return data
        finally:
            timer.cancel()
            if process.poll() is None:
                process.kill()


def list_archive(path, ext):
    if ext == "zip":
        with zipfile.ZipFile(path) as package:
            return [
                dict(path=name, size=item.file_size, kind=file_kind(name)[1],
                     selectable=not item.is_dir() and item.file_size <= UPLOAD_LIMIT
                     and not item.flag_bits & 1 and (item.external_attr >> 16) & 0o170000 != 0o120000)
                for item in zip_items(package) if archive_path(name := item.filename.rstrip("/"))
            ]
    tool = archive_tool()
    if not tool:
        raise ValueError("服务器未安装 7-Zip，无法读取此压缩包")
    output = bounded_output([tool, "l", "-slt", "-sccUTF-8", "-p-", "--", str(path)], 2_000_000, 25)
    entries = []
    description = output.decode("utf-8", errors="replace").replace("\r\n", "\n")
    for block in description.split("----------", 1)[-1].split("\n\n"):
        fields = dict(line.split(" = ", 1) for line in block.splitlines() if " = " in line)
        name = fields.get("Path", "")
        if not archive_path(name) or not fields.get("Size", "").isdigit():
            continue
        size = int(fields["Size"])
        selectable = (fields.get("Folder") != "+" and fields.get("Encrypted") != "+"
                      and "L" not in fields.get("Attributes", "") and "Symbolic Link" not in fields
                      and size <= UPLOAD_LIMIT)
        entries.append(dict(path=name, size=size, kind=file_kind(name)[1], selectable=selectable))
    if len(entries) > 1500 or sum(item["size"] for item in entries) > ZIP_LIMIT:
        raise ValueError("压缩包展开后超出大小或条目限制")
    return entries


def extract_archive(path, ext, member, size):
    if not archive_path(member) or not 0 <= size <= UPLOAD_LIMIT:
        raise ValueError("该条目无法取出")
    if ext == "zip":
        with zipfile.ZipFile(path) as package:
            zip_items(package)
            info = package.getinfo(member)
            if info.is_dir() or info.flag_bits & 1 or (info.external_attr >> 16) & 0o170000 == 0o120000:
                raise ValueError("该条目无法取出")
            with package.open(info) as handle:
                data = handle.read(size + 1)
    else:
        tool = archive_tool()
        if not tool:
            raise ValueError("未安装 7-Zip")
        command = [tool, "x", "-so", "-bd", "-spd", "-p-", "--", str(path), member]
        data = bounded_output(command, size, 25)
    if len(data) != size:
        raise ValueError("压缩包条目大小与目录记录不一致")
    return data


def xml_entry(package, key):
    info = package.getinfo(key)
    if info.file_size > 12_000_000:
        raise ValueError("文档内容过大")
    return ElementTree.fromstring(package.read(info))


def values(element, tag):
    return [node.text or "" for node in element.iter() if node.tag.rsplit("}", 1)[-1] == tag]


def office(path, ext):
    with zipfile.ZipFile(path) as package:
        entries = zip_items(package)
        names = {entry.filename for entry in entries}
        if ext == "docx":
            root = xml_entry(package, "word/document.xml")
            paragraphs = ["".join(values(node, "t")) for node in root.iter() if node.tag.endswith("}p")]
            return dict(text="\n".join(paragraphs)[:20000])
        if ext == "pptx":
            slides = sorted((name for name in names if re.fullmatch(r"ppt/slides/slide\d+\.xml", name)),
                            key=lambda name: int(re.search(r"(\d+)\.xml$", name)[1]))
            outline = [dict(title=f"第 {i + 1} 张", text="\n".join(values(xml_entry(package, name), "t"))[:2000])
                       for i, name in enumerate(slides[:60])]
            return dict(outline=outline, text="\n\n".join(item["text"] for item in outline)[:20000])
        strings = []
        if "xl/sharedStrings.xml" in names:
            strings = ["".join(values(node, "t")) for node in xml_entry(package, "xl/sharedStrings.xml")
                       if node.tag.endswith("}si")]
        workbook = xml_entry(package, "xl/workbook.xml")
        sheets = [node.get("name", "") for node in workbook.iter() if node.tag.endswith("}sheet")]
        parts = sorted((name for name in names if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", name)),
                       key=lambda name: int(re.search(r"(\d+)\.xml$", name)[1]))
        all_rows = []
        texts = []
        for i, name in enumerate(parts[:25]):
            rows = []
            for row in (node for node in xml_entry(package, name).iter() if node.tag.endswith("}row")):
                cells = []
                for cell in list(row)[:100]:
                    saved = values(cell, "v") or values(cell, "t")
                    value = saved[0] if saved else ""
                    if cell.get("t") == "s" and value.isdigit() and int(value) < len(strings):
                        value = strings[int(value)]
                    cells.append(value[:300])
                rows.append(cells)
                if len(rows) == 50:
                    break
            all_rows.append(rows)
            texts.append(f"工作表：{sheets[i] if i < len(sheets) else i + 1}\n" + "\n".join("\t".join(row) for row in rows))
        return dict(meta={"sheets": sheets}, table=all_rows[0] if all_rows else [],
                    text="\n\n".join(texts)[:20000])


def legacy(path, ext):
    command = {"doc": "antiword", "xls": "xls2csv", "ppt": "catppt"}[ext]
    executable = shutil.which(command)
    if not executable:
        raise ValueError("旧版 Office 解析器未安装，请另存为新版格式")
    output = bounded_output([executable, str(path)], 2_000_000, 20)
    return read_text(output)[:20000]


def pdf_ocr(path):
    tesseract = shutil.which("tesseract")
    if not tesseract:
        return []
    import pypdfium2 as pdfium

    languages = os.getenv("POLYLOGUE_OCR_LANG", "eng")
    pages = []
    with PDFIUM_LOCK, pdfium.PdfDocument(path) as document, tempfile.TemporaryDirectory() as folder:
        image_path = Path(folder) / "page.png"
        for i in range(min(len(document), 5)):
            with document[i] as page:
                width, height = page.get_size()
                scale = min(2.0, 2000 / max(width, height))
                with page.render(scale=scale) as bitmap:
                    bitmap.to_pil().save(image_path)
            result = subprocess.run([tesseract, str(image_path), "stdout", "-l", languages],
                                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=10, check=True)
            pages.append(dict(title=f"第 {i + 1} 页", text=result.stdout.decode("utf-8", "replace")[:2000]))
    return pages


def media_transcript(path):
    model = os.getenv("POLYLOGUE_WHISPER_MODEL")
    ffmpeg = shutil.which("ffmpeg")
    whisper = shutil.which("whisper-cli")
    if not model or not Path(model).is_file() or not ffmpeg or not whisper:
        return []
    with tempfile.TemporaryDirectory() as folder:
        audio = Path(folder) / "audio.wav"
        output = Path(folder) / "transcript"
        subprocess.run([ffmpeg, "-nostdin", "-loglevel", "error", "-protocol_whitelist", "file",
                        "-format_whitelist", "mov,mp3,wav,aac,ogg,flac,matroska,webm",
                        "-i", str(path), "-t", "180", "-vn", "-ac", "1", "-ar", "16000", str(audio)],
                       stdin=subprocess.DEVNULL, capture_output=True, timeout=35, check=True)
        subprocess.run([whisper, "-m", model, "-f", str(audio), "-l", "auto", "-oj", "-of", str(output)],
                       stdin=subprocess.DEVNULL, capture_output=True, timeout=150, check=True)
        result = json.loads(output.with_suffix(".json").read_text(encoding="utf-8"))
    return [dict(start=round(item["offsets"]["from"] / 1000, 3), text=item["text"].strip()[:2000])
            for item in result.get("transcription", [])[:250] if item["text"].strip()]


def analyze(path, info):
    ext, kind = info["ext"], info["kind"]
    preview, extracted, modality, limits = "none", "none", None, []
    values_out = {}
    try:
        if kind in {"text", "data"}:
            body = read_text(path.read_bytes())
            if ext == "json":
                json.loads(body)
            if ext in {"csv", "tsv"}:
                from itertools import islice
                values_out["table"] = [[cell[:500] for cell in row[:100]] for row in
                                       islice(csv.reader(io.StringIO(body), delimiter="\t" if ext == "tsv" else ","), 50)]
            values_out["text"] = body[:20000]
            extracted, modality = "text", "text"
        elif kind in {"doc", "sheet", "slides"}:
            if ext in {"docx", "xlsx", "pptx"}:
                values_out = office(path, ext)
            else:
                values_out["text"] = legacy(path, ext)
                limits.append("旧版 Office 仅提取文字")
            extracted, modality = "text", "text"
        elif kind == "pdf":
            from pypdf import PdfReader
            reader = PdfReader(path)
            if reader.is_encrypted:
                raise ValueError("PDF 已加密，请先解密")
            outline = [dict(title=f"第 {i + 1} 页", text=(page.extract_text() or "")[:2000])
                       for i, page in enumerate(reader.pages[:50])]
            body = "\n".join(item["text"] for item in outline).strip()
            values_out = dict(text=body[:20000] or None, outline=outline, meta={"pages": len(reader.pages)})
            preview = "native"
            if body:
                extracted, modality = "text", "text"
            else:
                try:
                    scanned = pdf_ocr(path)
                except (ValueError, OSError, RuntimeError, ImportError, subprocess.SubprocessError):
                    scanned = []
                body = "\n".join(item["text"] for item in scanned).strip()
                if body:
                    values_out.update(text=body[:20000], outline=scanned)
                    extracted, modality = "ocr", "text"
                    limits.append("仅 OCR 前 5 页；请核对识别文字")
                else:
                    limits.append("未找到文字层，也没有得到 OCR 结果")
            if len(reader.pages) > 50:
                limits.append("仅提取前 50 页文字")
        elif kind == "image":
            from PIL import Image, ImageOps
            Image.MAX_IMAGE_PIXELS = 30_000_000
            if ext in {"heic", "heif"}:
                from pillow_heif import register_heif_opener
                register_heif_opener()
            with Image.open(path) as img:
                img = ImageOps.exif_transpose(img)
                values_out["meta"] = {"width": img.width, "height": img.height}
                img.thumbnail((2200, 2200))
                img.convert("RGB").save(path.with_suffix(".jpg"), "JPEG", quality=86)
            preview, modality = "converted", "image"
            if ext == "gif":
                limits.append("模型读取第一帧")
        elif kind in {"audio", "video"}:
            preview = "native"
            try:
                transcript = media_transcript(path)
            except (ValueError, TypeError, KeyError, OSError, subprocess.SubprocessError):
                transcript = []
            if transcript:
                values_out.update(transcript=transcript, text="\n".join(item["text"] for item in transcript)[:20000])
                extracted, modality = "transcript", "text"
                limits.append("模型读取前 3 分钟的音轨转写文本")
            else:
                limits.append("可上传和播放；无可用的本地音轨转写")
        elif kind == "archive":
            values_out["entries"] = list_archive(path, ext)
            extracted = "listing"
        else:
            limits.append("可下载原文件；暂不支持预览或提取")
    except (ValueError, OSError, RuntimeError, ImportError, subprocess.SubprocessError, zipfile.BadZipFile,
            ElementTree.ParseError, KeyError, csv.Error, RecursionError) as error:
        return dict(status="failed", error=("此文件无法解析，请检查格式、加密状态及大小"
                                           if not isinstance(error, ImportError) else "此格式的解析组件未安装"),
                    processing=dict(preview="none", extracted="none", model_input=None, limits=[]))
    status = {"text": "text_extracted", "ocr": "text_extracted", "transcript": "transcribed"}.get(extracted, "previewable")
    return dict(**values_out, status=status,
                processing=dict(preview=preview, extracted=extracted, model_input=modality, limits=limits),
                preview_url=f"/api/sessions/{info['session_id']}/files/{info['id']}/content" if preview != "none" else None)
