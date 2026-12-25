"""Prints the setup link's template: management.src.yaml with prod.yaml inside it.

CloudFormation reads no YAML anchors, so they are expanded here too.
Usage: python3 infra/bootstrap/build.py > management.json
"""
import json
import pathlib

import yaml

HERE = pathlib.Path(__file__).parent


class Loader(yaml.SafeLoader):
    pass


def tag(loader, suffix, node):
    value = loader.construct_scalar(node) if isinstance(node, yaml.ScalarNode) else loader.construct_sequence(node, deep=True)
    if suffix == "Ref":
        return {"Ref": value}
    return {f"Fn::{suffix}": value.split(".", 1) if suffix == "GetAtt" else value}


Loader.add_multi_constructor("!", tag)


def load(name):
    return yaml.load((HERE / name).read_text(), Loader)


def build():
    out = load("management.src.yaml")
    out["Resources"]["ProductionAccess"]["Properties"]["TemplateBody"] = json.dumps(load("prod.yaml"))
    return out


if __name__ == "__main__":
    print(json.dumps(build(), indent=1))
