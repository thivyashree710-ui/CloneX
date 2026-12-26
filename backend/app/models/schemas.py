from __future__ import annotations
from typing import Literal
from pydantic import BaseModel, Field


class PathBody(BaseModel):
    path: str = Field(min_length=1, max_length=4096)


class ScanBody(BaseModel):
    path: str = Field(min_length=1, max_length=4096)
    recursive: bool = False
    sensitivity: Literal["strict", "balanced", "loose", "samevehicle", "everything", "label", "folders", "vehicle", "dupeguru", "modelfree"] = "balanced"
    apart: bool = False              # never put pictures from different folders in one group (for class-sorted folders)
    force: bool = False              # True = scan again even when nothing changed since the saved scan
    rotations: bool = False          # also match pictures turned 90 degrees (slower, more false matches)
    min_kb: int = Field(default=0, ge=0)   # loader: skip files smaller than this many KB (0 = no limit)
    max_kb: int = Field(default=0, ge=0)   # loader: skip files bigger than this many KB (0 = no limit)
    thorough: bool = True            # run every check in the chain; False = exact + hash look-alikes only (fast)


class NeverBody(BaseModel):
    paths: list[str] = Field(min_length=1, max_length=5000)
    on: bool = True


class MoveBody(BaseModel):
    paths: list[str] = Field(min_length=1, max_length=5000)
    dest: str = Field(min_length=1, max_length=4096)
    new_folder: str | None = Field(default=None, max_length=200)   # optional sub-folder to create inside dest
    mode: Literal["move", "copy"] = "move"
    with_labels: bool = True                                        # take each picture's YOLO label (.txt) along
    name_suffix: str | None = Field(default=None, max_length=200)   # export: rename each file to <old name>_<this>.<ext>


class DeleteBody(BaseModel):
    paths: list[str] = Field(min_length=1, max_length=5000)
    with_labels: bool = True


class MkdirBody(BaseModel):
    parent: str = Field(min_length=1, max_length=4096)
    name: str = Field(min_length=1, max_length=200)


class RenameBody(BaseModel):
    path: str = Field(min_length=1, max_length=4096)
    new_name: str = Field(min_length=1, max_length=200)
    with_labels: bool = True


class ExportRow(BaseModel):
    file: str = Field(max_length=500)
    cls: str = Field(alias="class", max_length=200)
    original: str = Field(max_length=4096)
    model_config = {"populate_by_name": True}


class ExportLabelsBody(BaseModel):
    dest: str = Field(min_length=1, max_length=4096)
    rows: list[ExportRow] = Field(max_length=200000)


class ExportGroupIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    paths: list[str] = Field(min_length=1, max_length=50000)


class ExportZipBody(BaseModel):
    groups: list[ExportGroupIn] = Field(min_length=1, max_length=200)
