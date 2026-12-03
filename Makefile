# Thin aliases for ./flaghub (see ./flaghub help).
SHELL := /bin/bash
.DEFAULT_GOAL := all

.PHONY: all up down restart logs status dev test challenges doctor creds reset re help

all: up

up down restart status dev test challenges doctor creds reset help:
	@./flaghub $@

logs:
	@./flaghub logs $(SVC)

re: reset up
