package mediastore

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"os"
)

// FromEnvOrFile accepts either the explicit environment configuration or one
// service-only Docker mount. Never combine credentials from different sources.
func FromEnvOrFile(path string) (Store, error) {
	store, err := FromEnv()
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(path)
	if errors.Is(err, os.ErrNotExist) {
		return store, nil
	}
	const limit = 4096
	if err != nil || store != nil || !info.Mode().IsRegular() || info.Size() > limit {
		return nil, errConfig
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, errConfig
	}
	defer f.Close()
	raw, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil || len(raw) > limit {
		return nil, errConfig
	}
	var cfg struct {
		Account string `json:"account_id"`
		Bucket  string `json:"bucket"`
		ID      string `json:"access_key_id"`
		Secret  string `json:"secret_access_key"`
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if dec.Decode(&cfg) != nil || dec.Decode(new(any)) != io.EOF {
		return nil, errConfig
	}
	return newR2(cfg.Account, cfg.Bucket, cfg.ID, cfg.Secret)
}
